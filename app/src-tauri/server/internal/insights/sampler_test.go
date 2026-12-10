package insights

import (
	"testing"
	"time"
)

// Current() must publish a snapshot on the fallback path and then serve the
// cached pointer without re-sampling — the Phase 72.3 guarantee that /current
// never blocks the request goroutine on live collection.
func TestSamplerCurrentCachesAndReuses(t *testing.T) {
	s := NewSampler()
	if s.last.Load() != nil {
		t.Fatal("fresh sampler should have no cached snapshot")
	}

	// Empty cache → one live sample, published to `last`.
	got := s.Current()
	if got == nil {
		t.Fatal("Current returned nil")
	}
	cached := s.last.Load()
	if cached == nil {
		t.Fatal("Sample must publish to the last cache")
	}

	// Subsequent calls return the SAME cached pointer (no fresh sample).
	if a, b := s.Current(), s.Current(); a != b || a != cached {
		t.Fatalf("Current should reuse the cached snapshot pointer (a=%p b=%p cached=%p)", a, b, cached)
	}
}

// A ticker-style Sample(true) publishes a snapshot that Current then serves.
func TestSamplePublishesForCurrent(t *testing.T) {
	s := NewSampler()
	snap := s.Sample(true)
	if snap == nil {
		t.Fatal("Sample returned nil")
	}
	if s.Current() != snap {
		t.Fatal("Current should serve the most recently sampled snapshot")
	}
}

// Phase 86: the docker / top sub-cadences are a call counter, not a clock.
func TestSampleCadenceCounter(t *testing.T) {
	s := NewSampler()
	// Pre-seed so the "nil → force run" escape hatch doesn't mask the modulo.
	s.lastDocker = []DockerContainer{}
	s.lastTop = []ProcInfo{}
	for n := uint64(0); n < 13; n++ {
		s.mu.Lock()
		calls := s.calls
		s.mu.Unlock()
		if calls != n {
			t.Fatalf("call %d: counter is %d", n, calls)
		}
		snap := s.Sample(true)
		if snap == nil {
			t.Fatalf("call %d: nil snapshot", n)
		}
	}
	if s.calls != 13 {
		t.Fatalf("counter should be 13, got %d", s.calls)
	}
	if dockerEvery != 6 || topEvery != 2 {
		t.Fatalf("cadence constants changed: docker=%d top=%d (update docs/vault/server-go.md)", dockerEvery, topEvery)
	}
}

// Off-cadence ticks carry the previous docker list forward instead of a blank.
func TestSampleReusesLastDocker(t *testing.T) {
	s := NewSampler()
	s.calls = 1 // not a docker tick
	s.lastDocker = []DockerContainer{{ID: "abc", State: "running"}, {ID: "def", State: "exited"}}
	snap := s.Sample(false)
	if snap.DockerTotal != 2 || snap.DockerRunning != 1 || len(snap.Docker) != 2 {
		t.Fatalf("cached docker not carried forward: total=%d running=%d", snap.DockerTotal, snap.DockerRunning)
	}
}

// The ticker walks /proc for the top list only while /current is being read.
func TestViewedWindow(t *testing.T) {
	s := NewSampler()
	now := time.Now()
	if s.Viewed(now) {
		t.Fatal("a sampler nobody has read must not count as viewed")
	}
	s.last.Store(&Snapshot{}) // so Current serves the cache, not a live sample
	s.Current()
	if !s.Viewed(time.Now()) {
		t.Fatal("Current must mark the sampler viewed")
	}
	if s.Viewed(time.Now().Add(topViewWindow + time.Second)) {
		t.Fatal("viewed must expire after topViewWindow")
	}
}

// A sample without the top list drops the cache (so the first viewed tick
// walks at once) and still sends top as [] — the Monitor calls top.slice().
func TestSampleWithoutTopDropsCacheAndKeepsTopNonNil(t *testing.T) {
	s := NewSampler()
	// Not a docker tick, and no forced docker list either.
	s.calls = 1
	s.lastDocker = []DockerContainer{}
	s.lastTop = []ProcInfo{{PID: 1, Name: "stale"}}
	snap := s.Sample(false)
	if s.lastTop != nil {
		t.Fatalf("lastTop should be dropped, got %v", s.lastTop)
	}
	if snap.Top == nil || len(snap.Top) != 0 {
		t.Fatalf("Top should be an empty non-nil slice, got %#v", snap.Top)
	}
}

// CPU% is the delta between two walks, not a lifetime average.
func TestProcCPUPctFromDelta(t *testing.T) {
	t0 := time.Unix(1000, 0)
	prev := procCPU{total: 10, at: t0}
	if pct, ok := procCPUPctFromDelta(prev, 15, t0.Add(10*time.Second)); !ok || pct != 50 {
		t.Fatalf("5 CPU-seconds in 10s should be 50%%, got %v ok=%v", pct, ok)
	}
	if pct, ok := procCPUPctFromDelta(prev, 30, t0.Add(10*time.Second)); !ok || pct != 200 {
		t.Fatalf("two busy cores should be 200%%, got %v ok=%v", pct, ok)
	}
	if _, ok := procCPUPctFromDelta(prev, 5, t0.Add(10*time.Second)); ok {
		t.Fatal("a counter that went back (pid reuse) must not give a delta")
	}
	if _, ok := procCPUPctFromDelta(prev, 12, t0); ok {
		t.Fatal("no time passed must not give a delta")
	}
}

// Only a tick that listed Docker itself writes docker_samples rows.
func TestDockerRowsOnlyWhenFresh(t *testing.T) {
	conts := []DockerContainer{{ID: "a", State: "running"}}
	if got := dockerRows(&Snapshot{Docker: conts, DockerFresh: false}); len(got) != 0 {
		t.Fatalf("carried-forward list must store no rows, got %d", len(got))
	}
	if got := dockerRows(&Snapshot{Docker: conts, DockerFresh: true}); len(got) != 1 {
		t.Fatalf("fresh list must store its rows, got %d", len(got))
	}
}

// A real walk returns at most n entries, sorted by CPU, and seeds the
// previous-walk map so the next walk can use a delta.
func TestTopProcessesWalk(t *testing.T) {
	top := topProcesses(5)
	if len(top) == 0 || len(top) > 5 {
		t.Fatalf("expected 1..5 processes, got %d", len(top))
	}
	for i := 1; i < len(top); i++ {
		if top[i].CPU > top[i-1].CPU {
			t.Fatalf("not sorted by CPU: %v", top)
		}
	}
	procPrevMu.Lock()
	n := len(procPrev)
	procPrevMu.Unlock()
	if n == 0 {
		t.Fatal("procPrev should hold the walked pids")
	}
}
