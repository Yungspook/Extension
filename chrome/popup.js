document.addEventListener('DOMContentLoaded', () => {
  const list = document.getElementById('list')
  const addBtn = document.getElementById('add')
  const refreshBtn = document.getElementById('refresh')
  const testBtn = document.getElementById('testBtn')
  const hostInput = document.getElementById('hostInput')
  const deviceInput = document.getElementById('deviceInput')
  const deviceFind = document.getElementById('deviceFind')
  const deviceResult = document.getElementById('deviceResult')

  const geoCache = {}

  function isPrivateIP(ip) {
    if (!ip) return false
    return /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(ip)
  }

  async function fetchGeo(hostOrIp) {
    if (!hostOrIp) return null
    // Only geolocate IPv4 public addresses. Skip hostnames and private/local IPs.
    if (!isIP(hostOrIp)) return null
    if (isPrivateIP(hostOrIp)) return null
    if (geoCache[hostOrIp]) return geoCache[hostOrIp]
    try {
      const url = 'https://ipapi.co/' + encodeURIComponent(hostOrIp) + '/json/'
      const res = await fetch(url)
      if (!res.ok) throw new Error('geo failed')
      const data = await res.json()
      geoCache[hostOrIp] = data
      return data
    } catch (e) {
      return null
    }
  }

  function extractHostname(input) {
    if (!input) return ''
    try {
      // works for URLs
      const u = new URL(input)
      return u.hostname
    } catch (_) {
      // fallback: strip protocol and path
      let s = String(input).trim()
      s = s.replace(/^https?:\/\//, '')
      s = s.split('/')[0]
      s = s.split(':')[0]
      return s
    }
  }

  function isMAC(s) {
    return /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(String(s).trim())
  }

  function isIP(s) {
    return /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(String(s).trim())
  }

  // CIDR / Subnet helper functions
  function ipToInt(ip) {
    return ip.split('.').reduce((acc, oct) => (acc << 8) + parseInt(oct, 10), 0) >>> 0
  }

  function intToIp(int) {
    return [(int >>> 24) & 0xFF, (int >>> 16) & 0xFF, (int >>> 8) & 0xFF, int & 0xFF].join('.')
  }

  function maskFromPrefix(prefix) {
    return prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0
  }

  function parseCIDR(input) {
    if (!input) return null
    let v = String(input).trim()
    // accept "IP/prefix" or "IP prefix"
    v = v.replace(/\s+/, '/')
    const parts = v.split('/')
    if (parts.length !== 2) return null
    const ip = parts[0].trim()
    let prefix = parseInt(parts[1].trim(), 10)
    if (!isIP(ip) || Number.isNaN(prefix) || prefix < 0 || prefix > 32) return null
    return { ip, prefix }
  }

  function calculateSubnet(cidr) {
    const parsed = parseCIDR(cidr)
    if (!parsed) return null
    const ipInt = ipToInt(parsed.ip)
    const maskInt = maskFromPrefix(parsed.prefix)
    const network = (ipInt & maskInt) >>> 0
    const broadcast = (network | (~maskInt >>> 0)) >>> 0
    const total = Math.pow(2, 32 - parsed.prefix)
    let usable
    if (parsed.prefix === 32) usable = 1
    else if (parsed.prefix === 31) usable = 2
    else usable = Math.max(0, total - 2)
    const first = parsed.prefix >= 31 ? network : (network + 1) >>> 0
    const last = parsed.prefix >= 31 ? broadcast : (broadcast - 1) >>> 0
    const netmask = intToIp(maskInt)
    const wildcard = intToIp((~maskInt) >>> 0)
    return {
      network: intToIp(network),
      broadcast: intToIp(broadcast),
      first, last,
      firstIp: intToIp(first),
      lastIp: intToIp(last),
      total, usable, netmask, wildcard, prefix: parsed.prefix
    }
  }

  function guessDeviceType(vendorText) {
    if (!vendorText) return 'Unknown'
    const v = vendorText.toLowerCase()
    if (v.includes('apple')) return 'Apple device (iPhone/iPad/Mac)'
    if (v.includes('samsung')) return 'Samsung device (phone/tv)'
    if (v.includes('huawei') || v.includes('honor')) return 'Mobile/Networking device'
    if (v.includes('intel') || v.includes('broadcom') || v.includes('qualcomm')) return 'Network interface / Wi‑Fi chip'
    if (v.includes('dell') || v.includes('hewlett') || v.includes('hp') || v.includes('lenovo')) return 'Computer or server'
    return 'Unknown device type (vendor: ' + vendorText + ')'
  }

  async function measureLatency(url) {
    if (!url) return -1
    try {
      const t0 = performance.now()
      // try a HEAD request first; fallback to GET
      await fetch(url, { method: 'HEAD', cache: 'no-store' })
      const t1 = performance.now()
      return Math.max(0, t1 - t0)
    } catch (e) {
      try {
        const t0 = performance.now()
        await fetch(url, { method: 'GET', cache: 'no-store' })
        const t1 = performance.now()
        return Math.max(0, t1 - t0)
      } catch (e2) {
        return -1
      }
    }
  }

  async function lookupDevice(value) {
    const v = String(value || '').trim()
    if (!v) {
      deviceResult.textContent = 'Enter an IP or MAC address.'
      return
    }

    if (isMAC(v)) {
      deviceResult.textContent = 'Looking up vendor for MAC...'
      try {
        // Use macvendors API (returns plain text vendor when available)
        const mac = v
        const res = await fetch('https://api.macvendors.com/' + encodeURIComponent(mac))
        if (!res.ok) throw new Error('vendor lookup failed')
        const vendor = await res.text()
        const typeGuess = guessDeviceType(vendor)
        deviceResult.innerHTML = `<div><strong>MAC:</strong> ${mac}</div><div><strong>Vendor:</strong> ${vendor || 'Unknown'}</div><div><strong>Guess:</strong> ${typeGuess}</div>`
      } catch (e) {
        deviceResult.textContent = 'Vendor lookup failed or blocked by CORS/public API limits.'
      }
      return
    }

    if (isIP(v)) {
      const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(v)
      deviceResult.textContent = isPrivate ? 'Private IP — geolocation is only available for public IPs.' : 'Looking up IP information...'
      try {
        const geo = isPrivate ? null : await fetchGeo(v)
        let infoHtml = `<div><strong>IP:</strong> ${v}</div>`
        if (geo) {
          infoHtml += `<div><strong>Location:</strong> ${geo.city || ''} ${geo.region || ''} ${geo.country_name || ''}</div>`
          infoHtml += `<div><strong>ISP / Org:</strong> ${geo.org || geo.asn || geo.isp || ''}</div>`
        } else {
          infoHtml += `<div><em>Location info not available</em></div>`
        }
        if (isPrivate) {
          infoHtml += `<div><em>Private network IP — MAC &amp; device discovery require router access or a native helper.</em></div>`
        } else {
          // For public IPs, attempt RDAP lookup for owner/org
          try {
            const rd = await fetch('https://rdap.arin.net/registry/ip/' + encodeURIComponent(v))
            if (rd.ok) {
              const rdj = await rd.json()
              const org = rdj.name || (rdj.entities && rdj.entities[0] && rdj.entities[0].vcardArray && rdj.entities[0].vcardArray[1] && rdj.entities[0].vcardArray[1][3])
              if (org) infoHtml += `<div><strong>Owner:</strong> ${org}</div>`
            }
          } catch (e) {
            // ignore
          }
        }
        deviceResult.innerHTML = infoHtml
      } catch (e) {
        deviceResult.textContent = 'IP lookup failed.'
      }
      return
    }

    deviceResult.textContent = 'Input not recognized as IPv4 or MAC address.'
  }

  function safetyBadgeFor(server, ip, latency) {
    // Simple heuristics: https is better, public IP preferable, low latency good
    const url = String(server.host || '')
    const usesHttps = url.startsWith('https://')
    if (!usesHttps) return { cls: 'bad', text: 'Insecure (no HTTPS)' }
    if (isPrivateIP(ip)) return { cls: 'warn', text: 'Local network' }
    if (latency < 0) return { cls: 'warn', text: 'Unreachable' }
    if (latency > 300) return { cls: 'warn', text: 'High latency' }
    return { cls: 'good', text: 'Likely safe' }
  }

  function render(servers = [], latencies = []) {
    const latencyMap = {}
    if (Array.isArray(latencies)) {
      latencies.forEach(l => { latencyMap[l.id] = l.latency })
    }
    if (!servers || servers.length === 0) {
      list.innerHTML = '<div class="card"><div class="row"><div class="small">No servers configured.</div></div></div>'
      return
    }
    list.innerHTML = ''
    servers.forEach(async (s) => {
      const lat = typeof latencyMap[s.id] === 'number' ? latencyMap[s.id] : null
      const geo = await fetchGeo(s.host)
      const ip = geo && geo.ip ? geo.ip : ''
      const loc = geo ? ((geo.city || '') + (geo.region ? ', ' + geo.region : '') + (geo.country_name ? ', ' + geo.country_name : '')) : ''
      const isp = geo ? (geo.org || geo.isp || geo.asn || '') : ''
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {}
      const downlink = conn.downlink || 0
      const effective = conn.effectiveType || 'unknown'
      const badge = safetyBadgeFor(s, ip, lat ?? -1)

      const card = document.createElement('div')
      card.className = 'card'
      card.innerHTML = `
        <div class="row">
          <div>
            <div style="font-weight:700">${s.label || s.host}</div>
            <div class="meta">${s.host}</div>
          </div>
          <div class="center">
            <div class="badge ${badge.cls}">${badge.text}</div>
          </div>
        </div>
        <div class="row">
          <div class="small muted">IP: ${ip || '—'}</div>
          <div class="small muted">Latency: ${lat == null ? '—' : (lat < 0 ? 'n/a' : Math.round(lat) + ' ms')}</div>
        </div>
        <div class="row">
          <div class="meta">Location: ${loc || 'Unknown'}</div>
          <div class="meta">ISP: ${isp || '—'}</div>
        </div>
        <div class="row">
          <div class="meta">Speed: ${(downlink||0).toFixed(1)} Mbps • ${effective}</div>
        </div>
      `
      list.appendChild(card)
    })
  }

  // Listen for updates from background script
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return
    if (msg.type === 'pingUpdate') {
      const lat = msg.data || []
      const servers = msg.servers || []
      render(servers, lat)
    }
  })

  // Buttons
  addBtn.addEventListener('click', () => {
    const host = prompt('Server URL (e.g. https://example.com)')
    if (host) {
      chrome.storage.local.get({ pingpulse_servers: [] }, (res) => {
        const servers = res.pingpulse_servers || []
        servers.push({ id: String(Date.now()), host, label: host })
        chrome.storage.local.set({ pingpulse_servers: servers }, () => {
          // trigger background to refresh
          chrome.runtime.sendMessage({ type: 'requestPing' })
        })
      })
    }
  })

  refreshBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'requestPing' })
  })

  testBtn.addEventListener('click', async () => {
    const host = (hostInput.value || '').trim()
    if (!host) return alert('Enter a host or URL to test')
    const normalized = host.startsWith('http') ? host : 'https://' + host
    const latency = await measureLatency(normalized)
    const geo = await fetchGeo(host)
    render([{ id: 'temp-'+Date.now(), host: host, label: host }], [{ id: 'temp-'+Date.now(), latency }])
    // also show a small notification-ish update
  })

  deviceFind?.addEventListener('click', async () => {
    await lookupDevice(deviceInput.value)
  })

  // Subnet calculator handlers
  const cidrInput = document.getElementById('cidrInput')
  const calcBtn = document.getElementById('calcSubnet')
  const subnetResult = document.getElementById('subnetResult')

  function renderSubnet(res) {
    if (!res) {
      subnetResult.textContent = 'Invalid CIDR input.'
      return
    }
    subnetResult.innerHTML = `
      <div><strong>Network:</strong> ${res.network}/${res.prefix}</div>
      <div><strong>Netmask:</strong> ${res.netmask}</div>
      <div><strong>Broadcast:</strong> ${res.broadcast}</div>
      <div><strong>First usable:</strong> ${res.firstIp}</div>
      <div><strong>Last usable:</strong> ${res.lastIp}</div>
      <div><strong>Total addresses:</strong> ${res.total}</div>
      <div><strong>Usable hosts:</strong> ${res.usable}</div>
      <div><strong>Wildcard mask:</strong> ${res.wildcard}</div>
    `
  }

  calcBtn?.addEventListener('click', () => {
    const v = cidrInput?.value || ''
    const out = calculateSubnet(v)
    renderSubnet(out)
  })

  cidrInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const out = calculateSubnet(cidrInput.value)
      renderSubnet(out)
    }
  })

  // allow Enter key on device input
  deviceInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') lookupDevice(deviceInput.value)
  })

  // Initial request for data
  chrome.runtime.sendMessage({ type: 'requestPing' })
  // Fallback render until data arrives
  render([], [])
})
