import * as vscode from 'vscode'
import * as ping from 'ping'
import * as si from 'systeminformation'

type Server = {
  id: string
  host: string
  label: string
  color?: string
}

type LatencyEntry = { id: string; latency: number }

let panel: vscode.WebviewPanel | undefined
let servers: Server[] = []
let latencyMap: Record<string, number> = {}
let lastNetStats: { rx?: number; tx?: number; ts?: number } = {}
let intervalHandle: NodeJS.Timer | undefined

const DEFAULT_SAMPLE_INTERVAL_MS = 1000

function ensurePanel(context: vscode.ExtensionContext) {
  if (panel) {
    panel.reveal()
    return panel
  }
  panel = vscode.window.createWebviewPanel(
    'pingpulse.dashboard',
    'PingPulse Dashboard',
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  )

  panel.webview.html = getWebviewContent(panel!.webview, context.extensionUri)

  panel.onDidDispose(() => {
    panel = undefined
    stopMonitoring()
  }, null, context.subscriptions)

  panel.webview.onDidReceiveMessage((message) => {
    switch (message.command) {
      case 'requestServers': {
        panel?.webview.postMessage({ type: 'servers', data: servers })
        return
      }
      case 'addServer': {
        promptAddServer(context)
        return
      }
    }
  }, undefined, context.subscriptions)

  return panel
}

function getWebviewContent(webview: vscode.Webview, extensionUri: vscode.Uri) {
  // Use CDN for Chart.js; lightweight UI
  const scriptNonce = Math.random().toString(36).slice(2, 15)
  return `<!DOCTYPE html>
  <html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; script-src 'nonce-${scriptNonce}' https:; style-src 'unsafe-inline';" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>PingPulse</title>
    <style>
      html, body { height: 100%; margin: 0; font-family: sans-serif; }
      #container { padding: 10px; }
      canvas { width: 100% !important; height: 300px !important; }
      .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 20px; }
      .card { border: 1px solid #ddd; border-radius: 8px; padding: 12px; background: #fff; }
      h3 { margin: 0 0 6px 0; font-size: 14px; color: #555; }
    </style>
  </head>
  <body>
  <div id="container">
    <div class="row">
      <div class="card" style="grid-column: span 2; display: flex; justify-content: space-between; align-items: center;">
        <div><strong>PingPulse</strong> — real-time server latency and data throughput</div>
        <button id="addBtn">Add Server</button>
      </div>
    </div>
    <div class="row">
      <div class="card">
        <h3>Latency (ms)</h3>
        <canvas id="latencyChart"></canvas>
      </div>
      <div class="card">
        <h3>Throughput (KB/s)</h3>
        <canvas id="throughputChart"></canvas>
      </div>
    </div>
  </div>
  <script nonce="${scriptNonce}" src="https://cdn.jsdelivr.net/npm/chart.js"></script>
  <script nonce="${scriptNonce}">
    const vscode = acquireVsCodeApi();
    const latencyCtx = document.getElementById('latencyChart').getContext('2d');
    const throughputCtx = document.getElementById('throughputChart').getContext('2d');
    let latencyChart = new Chart(latencyCtx, {
      type: 'line',
      data: { labels: [], datasets: [] },
      options: { responsive: true, scales: { x: { display: true }, y: { beginAtZero: true } } }
    });
    let throughputChart = new Chart(throughputCtx, {
      type: 'line',
      data: { labels: [], datasets: [] },
      options: { responsive: true, scales: { x: { display: true }, y: { beginAtZero: true } } }
    });

    function addOrUpdateDataset(chart, label, color) {
      let ds = chart.data.datasets.find(d => d.label === label);
      if (!ds) {
        ds = { label, data: [], borderColor: color || 'rgb(75,192,192)', fill: false } as any;
        chart.data.datasets.push(ds);
      }
      return ds;
    }

    function pushPoint(chart, label, value) {
      chart.data.labels.push(label);
      chart.data.datasets.forEach((d) => d.data.push(null));
      // Update all datasets with new value for their respective index
      chart.data.datasets.forEach((d) => {
        const idx = chart.data.labels.length - 1;
        d.data[idx] = value;
      });
      chart.update('none');
    }

    // Listen for messages from extension
    window.addEventListener('message', event => {
      const m = event.data;
      if (m.type === 'update') {
        const now = new Date().toLocaleTimeString();
        // latency: {id: latency}
        const latencyEntries = m.data.latency as LatencyEntry[];
        latencyEntries.forEach(le => {
          const color = '#'+(Math.floor(Math.random()*0xFFFFFF)).toString(16).padStart(6,'0');
          addOrUpdateDataset(latencyChart, le.id, color);
        });
        // Update latency values per server
        const latencyMapLocal = new Map<string, number>(latencyEntries.map(e => [e.id, e.latency]))
        // Build a single dataset per server is complex here; for simplicity, redraw all values in one dataset per server label
        const labels = Array.from(latencyEntries.map(e => e.id));
        latencyChart.data.labels = (latencyChart.data.labels.length>0) ? latencyChart.data.labels : [now];
        latencyEntries.forEach((e, idx) => {
          // ensure dataset exists for this server
          const color = '#'+(Math.floor(Math.random()*0xFFFFFF)).toString(16).padStart(6,'0');
          let ds = addOrUpdateDataset(latencyChart, e.id, color);
          if (!latencyChart.data.labels.includes(now)) latencyChart.data.labels.push(now);
          ds.data.push(e.latency);
        });
        latencyChart.update('none');

        // throughput
        if (m.data.throughput != null) {
          const v = m.data.throughput
          if (!throughputChart.data.labels.includes(now)) throughputChart.data.labels.push(now);
          // single dataset for throughput
          let ds = throughputChart.data.datasets[0];
          if (!ds) {
            ds = { label: 'Total', data: [], borderColor: 'rgb(75,192,192)', fill: false } as any;
            throughputChart.data.datasets.push(ds);
          }
          ds.data.push(v);
          throughputChart.update('none');
        }
      }
      if (m.type === 'servers') {
        // received initial server list
      }
    })

    // Request server list from extension
    vscode.postMessage({ command: 'requestServers' })

    document.getElementById('addBtn')?.addEventListener('click', () => {
      vscode.postMessage({ command: 'addServer' })
    })
  </script>
  </body>
  </html>`
}

async function promptAddServer(context: vscode.ExtensionContext) {
  const host = await vscode.window.showInputBox({ prompt: 'Enter game server host (hostname or IP)' })
  if (!host) return
  const label = await vscode.window.showInputBox({ prompt: 'Label for this server (optional)' }) || host
  const newServer: Server = { id: String(Date.now()), host, label }
  servers.push(newServer)
  await context.globalState.update('pingpulse.servers', servers)
  // Ping immediately and update UI if panel exists
  if (panel) {
    await updateDashboard(panel, newServer, -1)
  }
}

async function updateDashboard(p: vscode.WebviewPanel, s: Server, latency: number) {
  // Trigger an immediate ping so UI can reflect the new server
  const lp = await ping.promise.probe(s.host)
  p.webview.postMessage({ type: 'update', data: { latency: [{ id: s.id, latency: lp ? parseFloat(lp) * 0.0 + (lp ? Number(lp) : -1) : -1 }], throughput: 0 } })
}

function startMonitoring(context: vscode.ExtensionContext) {
  if (intervalHandle) return
  intervalHandle = setInterval(async () => {
    // Ping all servers
    const results: LatencyEntry[] = []
    for (const s of servers) {
      try {
        const res = await ping.promise.probe(s.host)
        const latency = res ? parseFloat(res) : -1
        latencyMap[s.id] = latency
        results.push({ id: s.id, latency: latency })
      } catch {
        latencyMap[s.id] = -1
        results.push({ id: s.id, latency: -1 })
      }
    }
    // Throughput sample via systeminformation
    let throughput = 0
    const stats = await si.networkStats()
    if (Array.isArray(stats)) {
      const sumRx = stats.reduce((acc, cur) => acc + (cur.rx_bytes ?? 0), 0)
      const sumTx = stats.reduce((acc, cur) => acc + (cur.tx_bytes ?? 0), 0)
      // Heuristic: use total bytes/sec if fields exist
      throughput = Math.max(0, (sumRx + sumTx) / 1024)
    }
    // Post to webview
    panel?.webview.postMessage({ type: 'update', data: { latency: results, throughput } })
  }, DEFAULT_SAMPLE_INTERVAL_MS)
}

function stopMonitoring() {
  if (intervalHandle) {
    clearInterval(intervalHandle)
    intervalHandle = undefined
  }
}

export function activate(context: vscode.ExtensionContext) {
  // Load servers from storage
  const stored = context.globalState.get<Server[]>('pingpulse.servers')
  if (stored && stored.length > 0) servers = stored
  else {
    // Seed with a sample (can be overwritten by user)
    servers = []
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('pingpulse.openDashboard', () => {
      const p = ensurePanel(context)
      startMonitoring(context)
    }),
    vscode.commands.registerCommand('pingpulse.addServer', () => {
      promptAddServer(context)
    }),
  )
}

export function deactivate() {
  stopMonitoring()
}
