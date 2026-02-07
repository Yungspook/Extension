/* Simple Chrome MV3 background script to ping configured servers periodically */
const DEFAULT_INTERVAL_MS = 2000
let servers = []

async function loadServers() {
  return new Promise((resolve) => {
    chrome.storage.local.get({ pingpulse_servers: [] }, (res) => {
      servers = res.pingpulse_servers || []
      if (servers.length === 0) {
        servers = [{ id: 'default', host: 'https://www.google.com', label: 'Google' }]
        chrome.storage.local.set({ pingpulse_servers: servers })
      }
      resolve(servers)
    })
  })
}

async function pingHost(url) {
  const t0 = performance.now()
  try {
    // Use a lightweight HEAD/no-cors request to estimate RTT
    await fetch(url, { method: 'HEAD', mode: 'no-cors', cache: 'no-store' })
    const t1 = performance.now()
    return Math.max(0, t1 - t0)
  } catch (e) {
    return -1
  }
}

async function tick() {
  await loadServers()
  const latencies = await Promise.all(servers.map(s => pingHost(s.host)))
  const payload = latencies.map((lat, idx) => ({ id: servers[idx].id, latency: lat }))
  chrome.runtime.sendMessage({ type: 'pingUpdate', data: payload, servers })
  chrome.storage.local.set({ pingpulse_last: { latency: payload, at: Date.now() } })
}

setInterval(() => tick(), DEFAULT_INTERVAL_MS)

// Respond to popup requests for latest data
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'requestPing') {
    chrome.storage.local.get(['pingpulse_last'], (res) => {
      const data = res.pingpulse_last || { latency: [], at: 0 }
      sendResponse(data)
    })
    return true
  }
})
