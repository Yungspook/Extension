# PingPulse Extension

A lightweight VS Code extension that helps you monitor game server latency (ping) and approximate data throughput in real-time. Useful for gamers and network diagnostics.

Features
- Ping configured game servers at regular intervals
- Real-time latency dashboard with per-server latencies
- Lightweight throughput estimator using system statistics
- In-editor dashboard with charts

How to use
- Install the extension in VS Code.
- Open the command palette (Ctrl/Cmd+P) and run: PingPulse: Open Dashboard
- Add a server (hostname or IP) and an optional label via PingPulse: Add Server.
- The dashboard shows latency charts and throughput charts. It updates every second by default.

Notes
- Throughput estimation is approximate and based on available system network stats.
- You may need to configure your environment for cross-platform network stats depending on OS.

Next steps
- Add per-server historical charts with export options
- Persist more settings in the VS Code settings UI
- Improve UI styling for gamer-friendly overlays
