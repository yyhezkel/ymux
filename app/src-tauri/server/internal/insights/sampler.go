package insights

import (
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/load"
	"github.com/shirou/gopsutil/v4/mem"
	gnet "github.com/shirou/gopsutil/v4/net"
	"github.com/shirou/gopsutil/v4/process"
)

// ─── JSON shapes (the /current snapshot) ────────────────────────────────

type CPUInfo struct {
	Pct     float64   `json:"pct"`
	PerCore []float64 `json:"per_core"`
	Load    []float64 `json:"load"`
}
type MemInfo struct {
	Total    uint64 `json:"total"`
	Used     uint64 `json:"used"`
	Cached   uint64 `json:"cached"`
	SwapUsed uint64 `json:"swap_used"`
}
type DiskInfo struct {
	Mount string  `json:"mount"`
	Total uint64  `json:"total"`
	Used  uint64  `json:"used"`
	Pct   float64 `json:"pct"`
}
type NetIface struct {
	Iface string `json:"iface"`
	RxBps uint64 `json:"rx_bps"`
	TxBps uint64 `json:"tx_bps"`
}
type ProcInfo struct {
	PID  int32   `json:"pid"`
	Name string  `json:"name"`
	CPU  float64 `json:"cpu"`
	RSS  uint64  `json:"rss"`
}

type Snapshot struct {
	TS            int64             `json:"ts"`
	CPU           CPUInfo           `json:"cpu"`
	Mem           MemInfo           `json:"mem"`
	Disks         []DiskInfo        `json:"disks"`
	Net           []NetIface        `json:"net"`
	DockerRunning int               `json:"docker_running"`
	DockerTotal   int               `json:"docker_total"`
	Top           []ProcInfo        `json:"top"`
	// Stored, not in /current JSON (the /docker endpoint serves the full list).
	NetRxBps uint64            `json:"-"`
	NetTxBps uint64            `json:"-"`
	Docker   []DockerContainer `json:"-"`

	// DockerFresh is true when this sample listed Docker itself. Only then
	// does the store write docker_samples rows: a carried-forward list is a
	// copy of the last one, and storing it every tick wrote 6x the rows.
	DockerFresh bool `json:"-"`
}

// ─── Sampler ────────────────────────────────────────────────────────────

type Sampler struct {
	mu          sync.Mutex
	lastNet     map[string][2]uint64 // iface -> {rxBytes, txBytes}
	lastNetT    time.Time
	dockerLogAt time.Time // rate-limit the docker-unavailable log

	// Phase 86 cadence. Docker list+stats and the top-processes walk are the
	// two expensive phases (measured 2.8s of a 3.1s sample on a 23-container
	// host), so they run on a sub-cadence of the ticker and the previous
	// result is carried forward on the other ticks. A call counter, not a
	// clock, so tests are deterministic. Guarded by mu.
	calls      uint64
	lastDocker []DockerContainer // nil until the first successful list (or after docker went away)
	lastTop    []ProcInfo

	// last holds the freshest snapshot produced by the background ticker.
	// /current serves it without blocking on live collection (Phase 72.3).
	last atomic.Pointer[Snapshot]

	// viewedAt is when /current was last read (unix nanoseconds, 0 = never).
	// Only the Monitor reads the top list, so the ticker walks /proc for it
	// only while a Monitor polled within topViewWindow (see Viewed).
	viewedAt atomic.Int64
}

func NewSampler() *Sampler {
	// gopsutil re-reads and parses /proc/stat for the boot time once PER
	// PROCESS inside CPUPercent unless this cache is on (default off). With
	// ~600 processes that doubled every /proc walk (top list + hygiene).
	// The boot time does not change while we run.
	process.EnableBootTimeCache(true)
	return &Sampler{lastNet: map[string][2]uint64{}}
}

// topViewWindow is how long after the last /current read the ticker keeps
// collecting the top list. The Monitor polls every 5s, so 60s covers a few
// missed polls; after it, the /proc walk stops until the next read.
const topViewWindow = 60 * time.Second

// Viewed reports whether /current was read within topViewWindow of now.
func (s *Sampler) Viewed(now time.Time) bool {
	v := s.viewedAt.Load()
	return v != 0 && now.Sub(time.Unix(0, v)) < topViewWindow
}

// Sub-cadences in Sample calls (5s ticker → docker every 30s, top every 10s).
const (
	dockerEvery = 6
	topEvery    = 2
)

// Current returns the freshest cached snapshot for the /current endpoint.
// The background ticker refreshes it every interval, so this NEVER blocks on
// live collection — a slow docker-stats round-trip or a hung disk mount could
// otherwise exceed the desktop's HTTP timeout and make the Monitor report the
// daemon "unreachable" (Phase 72.3 root cause: handleCurrent ran Sample(true)
// synchronously). Falls back to one live sample only before the first tick.
func (s *Sampler) Current() *Snapshot {
	s.viewedAt.Store(time.Now().UnixNano())
	if snap := s.last.Load(); snap != nil {
		return snap
	}
	return s.Sample(true)
}

// logDockerOnce logs why Docker is unavailable at most every 5 minutes, so the
// sampler's 0/0 count is explained in insights.log without spamming it.
func (s *Sampler) logDockerOnce() {
	s.mu.Lock()
	due := time.Since(s.dockerLogAt) > 5*time.Minute
	if due {
		s.dockerLogAt = time.Now()
	}
	s.mu.Unlock()
	if due {
		socket, reason, detail := dockerResolve()
		if reason == "" {
			reason = "api_error"
		}
		logDockerUnavailable(socket, reason, detail)
	}
}

// Sample collects one snapshot. includeTop adds the top-processes list, a
// walk of every /proc entry: the ticker passes Viewed(), so the walk runs only
// while a Monitor is open. A sample without it drops the cached list, so the
// first viewed tick walks at once instead of serving a stale one. Top is
// always a non-nil slice: the Monitor calls top.slice() on the JSON.
//
// Docker and top run every dockerEvery / topEvery calls; in between the
// snapshot carries the previous result (so /current never goes blank; the
// store writes docker_samples rows only on the fresh ticks, see DockerFresh). Call 0 runs everything, which also covers the
// pre-first-tick live fallback in Current().
func (s *Sampler) Sample(includeTop bool) *Snapshot {
	now := time.Now()
	snap := &Snapshot{TS: now.Unix()}
	t0 := now

	s.mu.Lock()
	n := s.calls
	s.calls++
	doDocker := n%dockerEvery == 0 || s.lastDocker == nil
	if !includeTop {
		s.lastTop = nil
	}
	doTop := includeTop && (n%topEvery == 0 || s.lastTop == nil)
	s.mu.Unlock()

	// CPU: overall % since last call (non-blocking), + per-core, + load avg.
	if pct, err := cpu.Percent(0, false); err == nil && len(pct) > 0 {
		snap.CPU.Pct = round1(pct[0])
	}
	if per, err := cpu.Percent(0, true); err == nil {
		snap.CPU.PerCore = make([]float64, len(per))
		for i, v := range per {
			snap.CPU.PerCore[i] = round1(v)
		}
	}
	if l, err := load.Avg(); err == nil {
		snap.CPU.Load = []float64{l.Load1, l.Load5, l.Load15}
	}

	// Memory + swap.
	if vm, err := mem.VirtualMemory(); err == nil {
		snap.Mem = MemInfo{Total: vm.Total, Used: vm.Used, Cached: vm.Cached}
	}
	if sw, err := mem.SwapMemory(); err == nil {
		snap.Mem.SwapUsed = sw.Used
	}

	// Disks: real (non-virtual) mounts only.
	if parts, err := disk.Partitions(false); err == nil {
		seen := map[string]bool{}
		for _, p := range parts {
			if seen[p.Mountpoint] || isVirtualFS(p.Fstype) {
				continue
			}
			seen[p.Mountpoint] = true
			if u, err := disk.Usage(p.Mountpoint); err == nil && u.Total > 0 {
				snap.Disks = append(snap.Disks, DiskInfo{
					Mount: p.Mountpoint, Total: u.Total, Used: u.Used,
					Pct: round1(u.UsedPercent),
				})
			}
		}
	}

	tDisk := time.Now()

	// Network rates (per-iface delta since last sample + aggregate).
	s.computeNet(snap, now)

	// Docker (best-effort; skipped if the socket is unreachable). Bounded
	// internally (concurrent per-container stats) so it can't stall a sample.
	var conts []DockerContainer
	if doDocker {
		var err error
		if conts, err = dockerList(); err != nil {
			s.logDockerOnce()
			conts = nil // docker down: report empty, retry next tick (nil forces doDocker)
		}
		s.mu.Lock()
		s.lastDocker = conts
		s.mu.Unlock()
	} else {
		s.mu.Lock()
		conts = s.lastDocker
		s.mu.Unlock()
	}
	snap.Docker = conts
	snap.DockerFresh = doDocker
	snap.DockerTotal = len(conts)
	for _, c := range conts {
		if c.State == "running" {
			snap.DockerRunning++
		}
	}
	tDocker := time.Now()

	if doTop {
		top := topProcesses(10)
		s.mu.Lock()
		s.lastTop = top
		s.mu.Unlock()
		snap.Top = top
	} else if includeTop {
		s.mu.Lock()
		snap.Top = s.lastTop
		s.mu.Unlock()
	}
	if snap.Top == nil {
		snap.Top = []ProcInfo{} // JSON [] not null: the Monitor calls top.slice()
	}

	// Timing self-diagnostic: if a sample is slow, log which phase ate the
	// budget so insights.log (served by /logs) pinpoints it. Metadata only.
	tEnd := time.Now()
	if d := tEnd.Sub(t0); d > 2*time.Second {
		logger.Warn("sample slow",
			"total_ms", d.Milliseconds(), "cpu_mem_disk_ms", tDisk.Sub(t0).Milliseconds(),
			"docker_ms", tDocker.Sub(tDisk).Milliseconds(), "top_ms", tEnd.Sub(tDocker).Milliseconds(),
			"include_top", includeTop, "did_docker", doDocker, "did_top", doTop)
	}

	s.last.Store(snap) // publish for /current (Phase 72.3)
	return snap
}

func (s *Sampler) computeNet(snap *Snapshot, now time.Time) {
	io, err := gnet.IOCounters(true)
	if err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dt := now.Sub(s.lastNetT).Seconds()
	first := s.lastNetT.IsZero() || dt <= 0
	var aggRx, aggTx uint64
	for _, c := range io {
		if c.Name == "lo" {
			continue
		}
		prev, ok := s.lastNet[c.Name]
		var rxBps, txBps uint64
		if ok && !first {
			if c.BytesRecv >= prev[0] {
				rxBps = uint64(float64(c.BytesRecv-prev[0]) / dt)
			}
			if c.BytesSent >= prev[1] {
				txBps = uint64(float64(c.BytesSent-prev[1]) / dt)
			}
		}
		s.lastNet[c.Name] = [2]uint64{c.BytesRecv, c.BytesSent}
		snap.Net = append(snap.Net, NetIface{Iface: c.Name, RxBps: rxBps, TxBps: txBps})
		aggRx += rxBps
		aggTx += txBps
	}
	s.lastNetT = now
	snap.NetRxBps = aggRx
	snap.NetTxBps = aggTx
}

// procCPU is one process's CPU seconds (user+system) at the previous walk.
type procCPU struct {
	total float64
	at    time.Time
}

// procPrev holds the previous walk's counters by pid, so topProcesses reports
// CPU% over the time since that walk (what `top` shows). gopsutil's
// CPUPercent is CPU time divided by process age — a lifetime average that
// ranks a long-lived idle process above one that is busy right now.
// Package-level because the ticker and GET /processes both walk.
var (
	procPrevMu sync.Mutex
	procPrev   map[int32]procCPU
)

// procCPUPctFromDelta is CPU% between two readings, 100 = one full core.
// ok is false when there is no usable delta (no time passed, or the counter
// went back because the pid was reused). Pure — unit-tested.
func procCPUPctFromDelta(prev procCPU, total float64, now time.Time) (pct float64, ok bool) {
	dt := now.Sub(prev.at).Seconds()
	if dt <= 0 || total < prev.total {
		return 0, false
	}
	return round1((total - prev.total) / dt * 100), true
}

// topProcesses walks /proc once: one stat read per process for the CPU
// counters, then the name and RSS only for the n it returns. A process seen
// for the first time falls back to the lifetime average.
func topProcesses(n int) []ProcInfo {
	procs, err := process.Processes()
	if err != nil {
		return nil
	}
	now := time.Now()
	procPrevMu.Lock()
	prev := procPrev
	procPrevMu.Unlock()

	type cand struct {
		p   *process.Process
		cpu float64
	}
	cur := make(map[int32]procCPU, len(procs))
	cands := make([]cand, 0, len(procs))
	for _, p := range procs {
		t, err := p.Times()
		if err != nil || t == nil {
			continue // gone, or not readable
		}
		total := t.User + t.System
		cur[p.Pid] = procCPU{total: total, at: now}
		pct, ok := 0.0, false
		if pv, had := prev[p.Pid]; had {
			pct, ok = procCPUPctFromDelta(pv, total, now)
		}
		if !ok {
			lifetime, _ := p.CPUPercent()
			pct = round1(lifetime)
		}
		cands = append(cands, cand{p: p, cpu: pct})
	}
	procPrevMu.Lock()
	procPrev = cur // also drops the pids that exited
	procPrevMu.Unlock()

	sort.Slice(cands, func(i, j int) bool { return cands[i].cpu > cands[j].cpu })
	if len(cands) > n {
		cands = cands[:n]
	}
	out := make([]ProcInfo, 0, len(cands))
	for _, c := range cands {
		name, _ := c.p.Name()
		var rss uint64
		if mi, err := c.p.MemoryInfo(); err == nil && mi != nil {
			rss = mi.RSS
		}
		out = append(out, ProcInfo{PID: c.p.Pid, Name: name, CPU: c.cpu, RSS: rss})
	}
	return out
}

func isVirtualFS(fstype string) bool {
	switch fstype {
	case "tmpfs", "devtmpfs", "proc", "sysfs", "cgroup", "cgroup2", "overlay",
		"squashfs", "devpts", "mqueue", "debugfs", "tracefs", "fusectl", "configfs":
		return true
	}
	return false
}

func round1(f float64) float64 { return float64(int64(f*10+0.5)) / 10 }

// RunSampler drives the periodic store-writing loop + hourly retention sweep.
func RunSampler(store *Store, sm *Sampler, interval time.Duration, stop <-chan struct{}) {
	if interval < time.Second {
		interval = 5 * time.Second
	}
	tick := time.NewTicker(interval)
	defer tick.Stop()
	sweep := time.NewTicker(time.Hour)
	defer sweep.Stop()
	// Prime the CPU/net deltas (first reading is a baseline).
	sm.Sample(false)
	for {
		select {
		case <-stop:
			return
		case <-tick.C:
			// While a Monitor polls /current, the cached snapshot carries the
			// top-processes list without a live (blocking) walk. With no
			// viewer the /proc walk is skipped: nothing else reads the list,
			// and it was an estimated three quarters of the daemon's CPU on a 600-process host.
			store.insert(sm.Sample(sm.Viewed(time.Now())))
		case <-sweep.C:
			store.Sweep()
		}
	}
}
