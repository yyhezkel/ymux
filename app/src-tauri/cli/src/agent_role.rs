//! Who sent this hook: the pane's own Claude, or a child agent it started.
//!
//! A `claude -p` that runs inside a pane (from the agent's Bash tool, say)
//! and an agent-team teammate in a split tmux pane are separate Claude
//! sessions. They inherit the pane's `YMUX_PANE_ID` (the env, or the tmux
//! session env), so without this check their Stop replaces the pane's brief
//! and light, and their SessionStart gets the pane's context injected.
//! Verified live on Claude Code 2.1.339; see docs/AGENT-CHILDREN.md § 3.1.
//!
//! The answer comes from the process tree, not the payload: no hook field
//! tells a child session apart. The hook runs as `ymux < sh < claude …`.
//! - The first `claude` above us is the SENDER. If its argv carries
//!   `--agent-id`, Claude Code started it as a split-pane teammate.
//! - If another `claude` sits further up, the sender is a CHILD.
//! - Otherwise it is the pane's MAIN session.
//!
//! Linux reads `/proc`; other unixes run one `ps`; Windows is not walked
//! (Claude Code never splits a zellij pane, and there is no cheap argv
//! read without a new dependency), so it always answers `Main`.

/// The sender's place in the agent tree, as far as the pane is concerned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AgentRole {
    /// The pane's own session. Today's behaviour applies.
    Main,
    /// A split-pane agent-team teammate (`claude --agent-id …`).
    Teammate,
    /// A Claude session started under another Claude (`claude -p` from Bash).
    Child,
}

impl AgentRole {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            AgentRole::Main => "main",
            AgentRole::Teammate => "teammate",
            AgentRole::Child => "child",
        }
    }
}

/// How far up the tree to look. A real chain is ~6 deep
/// (`ymux < sh < claude < zsh < claude < tmux`); the cap only bounds a loop.
#[cfg_attr(windows, allow(dead_code))]
const MAX_DEPTH: usize = 16;

/// How close to us the sender must be. Claude Code runs a hook through
/// `sh -c`, so it is normally the second entry; leave room for a wrapper.
const SENDER_WINDOW: usize = 4;

fn basename(s: &str) -> &str {
    s.rsplit(['/', '\\']).next().unwrap_or(s)
}

/// Is this argv a Claude Code process? Covers the `claude` launcher, the
/// native installer's `~/.local/share/claude/versions/<ver>` binary (what a
/// teammate is started as: its comm is the version string), and the npm
/// package run through node. Only argv[0] and argv[1] are looked at, so a
/// shell whose `-c` string mentions claude does not count.
pub(crate) fn is_claude(argv: &[String]) -> bool {
    argv.iter().take(2).any(|a| {
        let b = basename(a);
        b == "claude"
            || b == "claude.exe"
            || a.contains("/claude/versions/")
            || a.contains("@anthropic-ai/claude-code")
    })
}

/// Pure classifier. `chain[0]` is our parent, `chain[1]` its parent, …
pub(crate) fn classify(chain: &[Vec<String>]) -> AgentRole {
    let Some(sender) = chain.iter().take(SENDER_WINDOW).position(|a| is_claude(a)) else {
        return AgentRole::Main;
    };
    if chain[sender].iter().any(|a| a == "--agent-id") {
        return AgentRole::Teammate;
    }
    if chain[sender + 1..].iter().any(|a| is_claude(a)) {
        return AgentRole::Child;
    }
    AgentRole::Main
}

/// Classify the process that invoked this hook. Never fails: anything it
/// cannot read counts as `Main`, which is the pre-existing behaviour.
pub(crate) fn detect() -> AgentRole {
    classify(&ancestor_argvs())
}

/// `ppid` from a `/proc/<pid>/stat` line. The comm field is in parentheses
/// and may itself contain spaces or `)`, so split after the LAST `)`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn parse_stat_ppid(stat: &str) -> Option<u32> {
    let rest = &stat[stat.rfind(')')? + 1..];
    // " <state> <ppid> …"
    rest.split_whitespace().nth(1)?.parse().ok()
}

#[cfg(target_os = "linux")]
fn ancestor_argvs() -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut pid = std::os::unix::process::parent_id();
    while pid > 1 && out.len() < MAX_DEPTH {
        let argv: Vec<String> = std::fs::read(format!("/proc/{pid}/cmdline"))
            .map(|b| {
                b.split(|c| *c == 0)
                    .filter(|s| !s.is_empty())
                    .map(|s| String::from_utf8_lossy(s).into_owned())
                    .collect()
            })
            .unwrap_or_default();
        out.push(argv);
        let Some(ppid) = std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .ok()
            .and_then(|s| parse_stat_ppid(&s))
        else {
            break;
        };
        pid = ppid;
    }
    out
}

/// `ps -A -o pid=,ppid=,args=` → pid → (ppid, argv). `args` is split on
/// whitespace, so a path with a space breaks into pieces; only the basename
/// of the first two pieces matters to `is_claude`, which tolerates that.
#[cfg_attr(not(all(unix, not(target_os = "linux"))), allow(dead_code))]
pub(crate) fn parse_ps_table(text: &str) -> std::collections::HashMap<u32, (u32, Vec<String>)> {
    let mut map = std::collections::HashMap::new();
    for line in text.lines() {
        let mut it = line.split_whitespace();
        let (Some(pid), Some(ppid)) = (it.next(), it.next()) else {
            continue;
        };
        let (Ok(pid), Ok(ppid)) = (pid.parse::<u32>(), ppid.parse::<u32>()) else {
            continue;
        };
        map.insert(pid, (ppid, it.map(String::from).collect()));
    }
    map
}

#[cfg(all(unix, not(target_os = "linux")))]
fn ancestor_argvs() -> Vec<Vec<String>> {
    // One spawn for the whole table rather than one per level. Rule #3:
    // fixed argv, no shell.
    let Ok(out) = std::process::Command::new("ps")
        .args(["-A", "-o", "pid=,ppid=,args="])
        .output()
    else {
        return Vec::new();
    };
    let table = parse_ps_table(&String::from_utf8_lossy(&out.stdout));
    let mut chain = Vec::new();
    let mut pid = std::os::unix::process::parent_id();
    while pid > 1 && chain.len() < MAX_DEPTH {
        let Some((ppid, argv)) = table.get(&pid) else {
            break;
        };
        chain.push(argv.clone());
        pid = *ppid;
    }
    chain
}

#[cfg(windows)]
fn ancestor_argvs() -> Vec<Vec<String>> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(args: &[&str]) -> Vec<String> {
        args.iter().map(|s| s.to_string()).collect()
    }

    // Chains below are the shapes seen live on s5 (2026-12-08), argv only.

    #[test]
    fn interactive_session_in_a_pane_is_main() {
        let chain = vec![
            v(&["sh", "-c", "ymux claude-hook stop"]),
            v(&["claude"]),
            v(&["-zsh"]),
            v(&["tmux: server"]),
        ];
        assert_eq!(classify(&chain), AgentRole::Main);
    }

    #[test]
    fn claude_p_from_the_agents_bash_is_a_child() {
        let chain = vec![
            v(&["sh", "-c", "ymux claude-hook stop"]),
            v(&["claude", "-p", "reply ok", "--model", "haiku"]),
            v(&["/usr/bin/zsh", "-c", "source snap; eval 'claude -p ...'"]),
            v(&["claude"]),
            v(&["tmux: server"]),
        ];
        assert_eq!(classify(&chain), AgentRole::Child);
    }

    #[test]
    fn split_pane_teammate_is_a_teammate() {
        let chain = vec![
            v(&["sh", "-c", "ymux claude-hook stop"]),
            v(&[
                "/home/runner/.local/share/claude/versions/2.1.339",
                "--agent-id",
                "t2@session-df1fd6a8",
                "--team-name",
                "session-df1fd6a8",
                "--parent-session-id",
                "df1fd6a8-0000",
            ]),
            v(&["-zsh"]),
            v(&["tmux: server"]),
        ];
        assert_eq!(classify(&chain), AgentRole::Teammate);
    }

    #[test]
    fn npm_install_through_node_counts_as_claude() {
        let chain = vec![
            v(&["sh", "-c", "x"]),
            v(&["node", "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js", "-p"]),
            v(&["bash"]),
            v(&["node", "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"]),
        ];
        assert_eq!(classify(&chain), AgentRole::Child);
    }

    #[test]
    fn a_shell_string_that_mentions_claude_is_not_claude() {
        assert!(!is_claude(&v(&["zsh", "-c", "claude -p hi"])));
        assert!(!is_claude(&v(&["timeout", "400", "claude"])));
        assert!(is_claude(&v(&["/home/u/.local/bin/claude", "--resume", "x"])));
        assert!(is_claude(&v(&["C:\\Users\\u\\bin\\claude.exe"])));
    }

    #[test]
    fn no_claude_near_us_is_main_even_if_one_is_far_up() {
        // The sender must be within SENDER_WINDOW; a claude much higher up
        // does not make an unrelated process a child.
        let mut chain = vec![v(&["sh"]); SENDER_WINDOW];
        chain.push(v(&["claude"]));
        assert_eq!(classify(&chain), AgentRole::Main);
        assert_eq!(classify(&[]), AgentRole::Main);
    }

    #[test]
    fn stat_ppid_survives_a_comm_with_spaces_and_parens() {
        assert_eq!(parse_stat_ppid("4242 (tmux: server) S 1 4242 4242 0"), Some(1));
        assert_eq!(parse_stat_ppid("77 (a) b) c) R 55 77 77"), Some(55));
        assert_eq!(parse_stat_ppid("garbage"), None);
    }

    #[test]
    fn ps_table_parses_pid_ppid_and_args() {
        let t = parse_ps_table("  10     1 /sbin/launchd\n 200   10 claude -p hi\nbad line\n");
        assert_eq!(t.get(&200), Some(&(10, v(&["claude", "-p", "hi"]))));
        assert_eq!(t.get(&10).map(|e| e.0), Some(1));
        assert_eq!(t.len(), 2);
    }
}
