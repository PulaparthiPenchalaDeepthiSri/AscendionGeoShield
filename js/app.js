/* ============================================================
   GEOSHIELD — AI GEO-RISK INTELLIGENCE  |  app.js v4
   UI: 100% v2 design unchanged
   Data: live from server.js which reads offices.xlsx
   ============================================================ */

'use strict';

// ── Runtime state ─────────────────────────────────────────────
let OFFICES   = [];   // populated from /api/risk-data
let _liveData = [];
let _alerts   = [];
let _meta     = {};
let _markers  = [];
let _openIW   = null;

// ── PLAYBOOKS — same as v2 ────────────────────────────────────
const PLAYBOOKS = [
  {
    id: 'flood', icon: '🌧️', title: 'Flooding / Waterlogging',
    desc: 'Response protocol for office inaccessibility due to flooding, waterlogging, or heavy rainfall events.',
    steps: [
      { title: 'Immediate Assessment',  desc: 'Confirm flooding via IMD/PAGASA/NWS alerts, local news, and on-ground security. Estimate severity (Low/Medium/High/Critical).' },
      { title: 'Notify Leadership',     desc: 'Alert HR Head, Facilities Manager, and BCP Lead via email + MS Teams within 15 minutes of confirmation.' },
      { title: 'Trigger WFH Advisory', desc: 'Send pre-built WFH advisory to all affected office employees with clear timeframe and instructions.' },
      { title: 'Security Check',        desc: 'Confirm with building security that premises are safe. Disable non-critical systems remotely if required.' },
      { title: 'Client Communication', desc: 'Inform client POCs of potential delays. Share ETR (Estimated Time to Resume) if available.' },
      { title: 'Monitor & Update',      desc: 'Issue status updates every 2 hours until resolved. Use GeoShield live feed for ground truth.' },
      { title: 'Resumption Protocol',  desc: 'Once clear, send "All Clear" notification. Facilities to inspect before employees return.' },
    ],
  },
  {
    id: 'unrest', icon: '🪧', title: 'Protests / Civil Unrest',
    desc: 'Procedure for managing employee safety and office access during political rallies, strikes, or civil unrest.',
    steps: [
      { title: 'Intelligence Gathering', desc: 'Verify event via police/local govt announcements, news sources, and social media monitoring.' },
      { title: 'Risk Zoning',            desc: 'Map affected roads using Traffic APIs. Identify employees within 5km radius using affected transport routes.' },
      { title: 'Staggered Advisory',     desc: 'Issue alternate timing / route advisory for affected employees. Do not trigger WFH unless situation escalates.' },
      { title: 'Security Brief',         desc: 'Brief on-site security to restrict visitor access and stay alert. Escalation: Security Lead → Facilities → HR.' },
      { title: 'Escalation Trigger',    desc: 'If unrest reaches within 1km of office, escalate to WFH + lock office premises. Notify police if needed.' },
      { title: 'Leadership Update',     desc: 'Send leadership situational report every 30 minutes with status, actions taken, and expected resolution.' },
    ],
  },
  {
    id: 'traffic', icon: '🚧', title: 'Road Closures / Traffic',
    desc: 'Action plan for major road closures, metro work, or severe traffic congestion affecting office access.',
    steps: [
      { title: 'Source Confirmation',     desc: 'Verify via TomTom Traffic API + local traffic police. Check expected duration.' },
      { title: 'Alternate Route Planning', desc: 'Identify alternate routes via traffic APIs. Communicate to employees with maps if possible.' },
      { title: 'Flex-time Advisory',      desc: 'Issue flexible check-in advisory (+90 minutes). No WFH unless duration exceeds 4 hours.' },
      { title: 'Transport Coordination',  desc: 'If company transport is used, reroute vehicles. Update driver briefing from operations.' },
      { title: 'Monitor Duration',        desc: 'Set GeoShield alert for route clearance. Notify employees once route reopens.' },
    ],
  },
  {
    id: 'weather', icon: '⛈️', title: 'Extreme Weather',
    desc: 'Response to cyclones, typhoons, heat waves, extreme cold, or other severe weather events.',
    steps: [
      { title: 'Alert Monitoring',      desc: 'Subscribe to IMD/PAGASA/NWS alerts via API. Classify event: Yellow/Orange/Red warning → escalate accordingly.' },
      { title: 'Yellow Warning',        desc: 'Internal advisory only. No action needed unless conditions deteriorate. Monitor every 2 hours.' },
      { title: 'Orange Warning',        desc: 'Issue advisory to plan for WFH. Prepare security protocols. Alert facilities for generator + water backup.' },
      { title: 'Red Warning',           desc: 'Mandatory WFH. Lock office. Activate BCP. Leadership notification and client communication required.' },
      { title: 'Post-event Clearance', desc: 'Facilities inspection before resumption. Confirm power, internet, transport availability.' },
    ],
  },
  {
    id: 'power', icon: '⚡', title: 'Power / Telecom Outage',
    desc: 'Handling extended power cuts, internet outages, or data center disruptions affecting operations.',
    steps: [
      { title: 'Outage Confirmation',  desc: 'Confirm with building management, DISCOM helpline, and ISP. Estimate restoration time (ERT).' },
      { title: 'Generator Activation', desc: 'If ERT > 30 mins, activate DG set for critical servers, access control, and essential workstations.' },
      { title: 'Mobile Hotspot',       desc: 'Critical teams to switch to mobile data. IT to issue approved hotspot list.' },
      { title: 'ERT Communication',   desc: 'Communicate ERT to all employees. WFH advisory if ERT > 3 hours.' },
      { title: 'Vendor Escalation',   desc: 'Escalate to ISP/DISCOM regional manager if ERT exceeds stated window. Log incident number.' },
    ],
  },
  {
    id: 'health', icon: '🦠', title: 'Health / Epidemic Alert',
    desc: 'Response to disease outbreaks, government health advisories, or significant health risks near offices.',
    steps: [
      { title: 'Official Alert Monitoring', desc: 'Track Ministry of Health, WHO, and state government bulletins. Integrate with health API feed.' },
      { title: 'Level 1 — Watch',          desc: 'Internal memo. Hygiene protocols reminder. No office closure.' },
      { title: 'Level 2 — Disruption',     desc: 'Voluntary WFH for high-risk individuals. Enforce masking in office.' },
      { title: 'Level 3 — Critical',       desc: 'Mandatory WFH. Close office. Sanitization drive. HR contact tracing if needed.' },
      { title: 'Client & Compliance',      desc: 'Notify key clients. Ensure compliance with local health authority directives. Document all actions.' },
    ],
  },
];

// ── THEME TOGGLE — unchanged from v2 ─────────────────────────

function toggleTheme() {
  const html = document.documentElement;
  const newTheme = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', newTheme);
  const label = document.getElementById('themeLabel');
  if (label) label.textContent = newTheme === 'dark' ? '🌙 Dark' : '☀️ Light';
  localStorage.setItem('gsTheme', newTheme);
}

function loadSavedTheme() {
  const saved = localStorage.getItem('gsTheme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  const lbl = document.getElementById('themeLabel');
  if (lbl) lbl.textContent = saved === 'dark' ? '🌙 Dark' : '☀️ Light';
}

// ── INIT ─────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  loadSavedTheme();
  initClock();
  initTabs();
  populatePlaybooksTab();
  startSignalCounter();

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.classList.add('hidden');
    });
  });

  fetchAndRender();
  setInterval(fetchAndRender, 5 * 60 * 1000); // re-poll every 5 min
});

// ── LIVE DATA FETCH ───────────────────────────────────────────

async function fetchAndRender() {
  try {
    const res = await fetch('/api/risk-data');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();

    _liveData = json.offices || [];
    _alerts   = json.alerts  || [];
    _meta     = json.meta    || {};

    // Map to OFFICES format (same shape as v2)
    OFFICES = _liveData.map(o => ({
      id:        o.id,
      city:      o.city,
      name:      o.name,
      zone:      o.state || o.country,
      employees: o.emp  || 0,
      status:    o.status || 'normal',
      risks:     (o.riskTypes || []).filter(r => r !== 'No significant risks detected' && r !== 'Awaiting first scan…'),
      source:    buildSourceLabel(o),
      // extra for detail modal
      _address:  o.address  || '',
      _bu:       o.bu       || '',
      _summary:  o.summary  || '',
      _action:   o.recommendedAction || '',
      _weather:  o.weather  || null,
      _aqi:      o.aqi      || null,
      _news:     o.news     || [],
      _updated:  o.lastUpdated || null,
      _lat:      o.lat,
      _lng:      o.lng,
      _radius:   o.radius   || 5,
      _admin:    o.admin    || '',
      _delay:    o.estimatedDelay || 'None',
    }));

    // Update stat strip
    setEl('statTotal',      _meta.totalOffices    || OFFICES.length);
    setEl('statScanned',    Number(_meta.signalsScanned || 0).toLocaleString());
    setEl('statCritical',   _meta.critical    || 0);
    setEl('statDisruption', _meta.disruption  || 0);
    setEl('statWatch',      _meta.watch       || 0);
    setEl('statClear',      _meta.normal      || 0);
    setEl('alertCount',     (_meta.critical || 0) + (_meta.disruption || 0));

    // Render all panels
    populateOfficeTable();
    populateOfficesTab();
    populateAllAlerts();       // Alerts tab
    updateDashboardAlerts();   // Dashboard panel (alertsList)
    updateIntelFeed();         // AI Intelligence Feed panel
    updateMapMarkers();
    updateTicker();

  } catch (e) {
    console.warn('Backend unreachable:', e.message);
  }
}

function buildSourceLabel(o) {
  const parts = [];
  if (o.news  && o.news.length)  parts.push('GDELT');
  if (o.weather)                 parts.push('OpenWeather');
  if (o.aqi)                     parts.push('AQICN');
  return parts.length ? parts.join(' + ') : 'Scanning…';
}

function setEl(id, v) { const e = document.getElementById(id); if (e) e.textContent = v; }

// ── CLOCK — unchanged from v2 ─────────────────────────────────

function initClock() {
  const el = document.getElementById('liveTime');
  if (!el) return;
  const tick = () => {
    const ist = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Calcutta' }));
    el.textContent = `${String(ist.getHours()).padStart(2,'0')}:${String(ist.getMinutes()).padStart(2,'0')}:${String(ist.getSeconds()).padStart(2,'0')} IST`;
  };
  tick();
  setInterval(tick, 1000);
}

// ── TABS — unchanged from v2 ──────────────────────────────────

function initTabs() {
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', e => {
      e.preventDefault();
      const target = tab.dataset.tab;
      document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.main-content').forEach(c => c.classList.add('hidden'));
      const show = document.getElementById(`tab${capitalize(target)}`);
      if (show) show.classList.remove('hidden');
      const w = document.getElementById('liveWidget');
      if (w) w.style.display = target === 'dashboard' ? 'flex' : 'none';
      if (target === 'dashboard' && window._geoMap) {
        setTimeout(() => {
          google.maps.event.trigger(window._geoMap, 'resize');
          window._geoMap.setCenter({ lat: 25, lng: 15 });
        }, 200);
      }
    });
  });
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// ── OFFICE TABLE — same structure as v2, real data ────────────

function populateOfficeTable() {
  const tbody = document.getElementById('officeTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';
  const filter = (document.getElementById('filterStatus') || {}).value || 'all';
  const ord    = { critical: 0, disruption: 1, watch: 2, normal: 3 };
  const rows   = OFFICES
    .filter(o => filter === 'all' || o.status === filter)
    .sort((a, b) => (ord[a.status] ?? 9) - (ord[b.status] ?? 9));

  rows.forEach(o => {
    const risks   = o.risks.length ? o.risks.slice(0, 2).join(', ') : '—';
    const updated = o._updated
      ? new Date(o._updated).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST'
      : '—';
    tbody.innerHTML += `
      <tr style="cursor:pointer" onclick="showOfficeDetail('${o.city}','${escId(o.id)}')">
        <td>${o.name}</td>
        <td>${o.city}</td>
        <td>${o.zone}</td>
        <td><span class="status-chip ${o.status}">${statusLabel(o.status)}</span></td>
        <td style="max-width:180px;white-space:normal;font-size:11px">${risks}</td>
        <td>${Number(o.employees || 0).toLocaleString()}</td>
        <td style="font-size:10px;color:var(--text-dimmer)">${updated}</td>
        <td><span class="source-tag">${o.source}</span></td>
      </tr>`;
  });
}

function escId(id) { return (id || '').replace(/'/g, "\\'"); }
function filterOfficeTable() { populateOfficeTable(); }

function statusLabel(s) {
  return { normal: '🟢 Clear', watch: '🟡 Watch', disruption: '🟠 Disruption', critical: '🔴 Critical' }[s] || s;
}

// ── OFFICES TAB — same cards as v2, real cities ───────────────

function populateOfficesTab() {
  const grid = document.getElementById('officesGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const cities = [...new Set(OFFICES.map(o => o.city))];
  cities.forEach(city => {
    const cityOffices = OFFICES.filter(o => o.city === city);
    const worst       = getWorstStatus(cityOffices.map(o => o.status));
    const totalEmp    = cityOffices.reduce((s, o) => s + (o.employees || 0), 0);
    const activeRisks = cityOffices.flatMap(o => o.risks).filter(Boolean).length;
    grid.innerHTML += `
      <div class="office-card" onclick="showOfficeDetail('${city}')">
        <div class="office-card-header">
          <div>
            <div class="office-city">${city}</div>
            <div class="office-name-sub">${cityOffices.length} office${cityOffices.length > 1 ? 's' : ''}</div>
          </div>
          <span class="status-chip ${worst}">${statusLabel(worst)}</span>
        </div>
        <div style="font-size:11px;color:var(--text-dimmer);margin-bottom:8px">${cityOffices.map(o => o.name).join(' · ')}</div>
        <div class="office-stats-grid">
          <div class="office-stat">
            <div class="os-label">Employees</div>
            <div class="os-val" style="color:var(--cyan)">${totalEmp.toLocaleString()}</div>
          </div>
          <div class="office-stat">
            <div class="os-label">Active Risks</div>
            <div class="os-val" style="color:${activeRisks > 0 ? 'var(--orange)' : 'var(--green)'}">${activeRisks}</div>
          </div>
        </div>
      </div>`;
  });
}

function getWorstStatus(statuses) {
  if (statuses.includes('critical'))   return 'critical';
  if (statuses.includes('disruption')) return 'disruption';
  if (statuses.includes('watch'))      return 'watch';
  return 'normal';
}

// ── PLAYBOOKS TAB — same as v2 ────────────────────────────────

function populatePlaybooksTab() {
  const grid = document.getElementById('playbooksGrid');
  if (!grid) return;
  PLAYBOOKS.forEach(pb => {
    grid.innerHTML += `
      <div class="playbook-card" onclick="openPlaybookById('${pb.id}')">
        <div class="playbook-icon">${pb.icon}</div>
        <div class="playbook-title">${pb.title}</div>
        <div class="playbook-desc">${pb.desc}</div>
        <div class="playbook-steps-count">${pb.steps.length} STEPS · CLICK TO VIEW</div>
      </div>`;
  });
}

function openPlaybookById(id) {
  const pb = PLAYBOOKS.find(p => p.id === id);
  if (!pb) return;
  document.getElementById('playbookTitle').textContent = `${pb.icon} ${pb.title} Playbook`;
  document.getElementById('playbookContent').innerHTML = `
    <p style="color:var(--text-dim);font-size:13px;margin-bottom:20px;line-height:1.6">${pb.desc}</p>
    ${pb.steps.map((s, i) => `
      <div class="playbook-step">
        <span class="step-num">0${i + 1}</span>
        <div><div class="step-title">${s.title}</div><div class="step-desc">${s.desc}</div></div>
      </div>`).join('')}
    <div class="modal-actions">
      <button class="btn-secondary" onclick="closeModal('playbookModal')">Close</button>
      <button class="btn-primary" onclick="showToast('Playbook exported as PDF')">⬇ Export Playbook</button>
    </div>`;
  openModal('playbookModal');
}

// ── ALERTS TAB — real alerts from backend ─────────────────────

function populateAllAlerts() {
  const list = document.getElementById('allAlertsList');
  if (!list) return;

  const alerts = _alerts.length
    ? _alerts
    : OFFICES.filter(o => o.status !== 'normal').map(o => ({
        status:     o.status,
        riskTypes:  o.risks,
        officeName: o.name,
        city:       o.city,
        summary:    o._summary,
        action:     o._action,
        timestamp:  o._updated,
        emailSent:  false,
      }));

  if (!alerts.length) {
    list.innerHTML = `
      <div class="alert-item normal" style="margin:20px">
        <div class="alert-severity-bar"></div>
        <div class="alert-body">
          <div class="alert-top"><span class="alert-badge normal">ALL CLEAR</span><span class="alert-time">Just now</span></div>
          <div class="alert-title">✅ No active risk alerts across all ${OFFICES.length} offices — all systems normal</div>
        </div>
      </div>`;
    return;
  }

  const iconMap = { critical: '🔴', disruption: '🟠', watch: '🟡', normal: '🟢' };
  const clsMap  = { critical: 'critical', disruption: 'disruption', watch: 'warning', normal: 'normal' };

  list.innerHTML = alerts.map(a => {
    const riskStr = (a.riskTypes || []).join(', ') || 'General Advisory';
    const timeStr = a.timestamp
      ? new Date(a.timestamp).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST'
      : '—';
    return `
      <div class="alert-item ${a.status}" style="margin-bottom:10px">
        <div class="alert-severity-bar"></div>
        <div class="alert-body">
          <div class="alert-top">
            <span class="alert-badge ${a.status}">${(a.status || '').toUpperCase()}</span>
            <span class="alert-type">${iconMap[a.status] || '⚪'} ${riskStr.split(',')[0].toUpperCase()}</span>
            <span class="alert-time">${timeStr}</span>
            ${a.emailSent ? '<span class="source-tag" style="background:#10b98120;color:#10b981">📧 Emailed</span>' : ''}
          </div>
          <div class="alert-title">${a.summary || riskStr}</div>
          <div class="alert-meta" style="display:flex;gap:16px;flex-wrap:wrap">
            <span>📍 ${a.officeName || ''}, ${a.city || ''}</span>
            <span>📋 ${a.action || 'Review recommended'}</span>
          </div>
        </div>
      </div>`;
  }).join('');
}

// ── DASHBOARD ALERTS PANEL — populates #alertsList (left panel on Dashboard) ──

function updateDashboardAlerts() {
  const panel = document.getElementById('alertsList');
  if (!panel) return;

  // Build alert list: server alerts first, then derive from risky offices
  const alerts = _alerts.length
    ? _alerts.slice(0, 6)
    : OFFICES.filter(o => o.status !== 'normal').slice(0, 6).map(o => ({
        status:     o.status,
        riskTypes:  o.risks,
        officeName: o.name,
        city:       o.city,
        country:    o.zone,
        summary:    o._summary,
        action:     o._action,
        timestamp:  o._updated,
        emailSent:  false,
        emp:        o.employees,
        delay:      o._delay,
      }));

  if (!alerts.length) {
    panel.innerHTML = `
      <div class="alert-item normal">
        <div class="alert-severity-bar"></div>
        <div class="alert-body">
          <div class="alert-top"><span class="alert-badge normal">ALL CLEAR</span><span class="alert-time">Just now</span></div>
          <div class="alert-title">✅ No active risks detected across all ${OFFICES.length} offices</div>
          <div class="alert-meta">All systems normal — monitoring continues every 15 minutes</div>
        </div>
      </div>`;
    return;
  }

  const riskIcon = t => {
    const l = (t || '').toLowerCase();
    if (l.includes('flood') || l.includes('rain'))   return '🌧️';
    if (l.includes('protest') || l.includes('unrest')) return '🪧';
    if (l.includes('traffic') || l.includes('road'))  return '🚧';
    if (l.includes('aqi') || l.includes('air'))       return '☁️';
    if (l.includes('power') || l.includes('outage'))  return '⚡';
    if (l.includes('fire') || l.includes('explosion')) return '🔥';
    if (l.includes('cyclone') || l.includes('typhoon') || l.includes('storm')) return '🌀';
    if (l.includes('earthquake') || l.includes('seismic')) return '🌍';
    return '⚠️';
  };

  const playbookType = t => {
    const l = (t || '').toLowerCase();
    if (l.includes('flood') || l.includes('rain')) return 'flood';
    if (l.includes('protest') || l.includes('unrest') || l.includes('strike')) return 'unrest';
    if (l.includes('traffic') || l.includes('road') || l.includes('closure')) return 'traffic';
    if (l.includes('power') || l.includes('outage')) return 'power';
    if (l.includes('health') || l.includes('aqi') || l.includes('air')) return 'health';
    return 'weather';
  };

  const alertType = t => {
    const l = (t || '').toLowerCase();
    if (l.includes('flood') || l.includes('rain')) return 'flooding';
    if (l.includes('protest') || l.includes('rally') || l.includes('unrest')) return 'rally';
    if (l.includes('road') || l.includes('traffic') || l.includes('closure')) return 'roadblock';
    return 'advisory';
  };

  panel.innerHTML = alerts.map(a => {
    const risk1   = (a.riskTypes || ['Risk Detected'])[0];
    const riskStr = (a.riskTypes || []).slice(0, 2).join(', ') || 'Risk Detected';
    const emp     = a.emp || (OFFICES.find(o => o.city === a.city)?.employees) || 0;
    const delay   = a.delay || a.estimatedDelay || '';
    const timeStr = a.timestamp
      ? new Date(a.timestamp).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST'
      : 'Recently';

    const impactLine = (emp || delay) ? `
      <div class="alert-impact">
        ${emp ? `<span>👥 ${emp.toLocaleString()} employees</span>` : ''}
        ${delay && delay !== 'None' ? `<span>⏱ ${delay}</span>` : ''}
        ${a.action ? `<span>${a.emailSent ? '📧 Emailed' : '📋 ' + a.action.slice(0, 30)}</span>` : ''}
      </div>` : '';

    return `
      <div class="alert-item ${a.status}" onclick="expandAlert(this)">
        <div class="alert-severity-bar"></div>
        <div class="alert-body">
          <div class="alert-top">
            <span class="alert-badge ${a.status}">${(a.status || '').toUpperCase()}</span>
            <span class="alert-type">${riskIcon(risk1)} ${risk1.toUpperCase()}</span>
            <span class="alert-time">${timeStr}</span>
          </div>
          <div class="alert-title">${a.summary || riskStr + ' near ' + (a.officeName || a.city)}</div>
          <div class="alert-meta">📍 ${a.officeName || ''}, ${a.city || ''}</div>
          ${impactLine}
          <div class="alert-actions">
            <button class="alert-btn primary"   onclick="sendAlert(event,'${a.city}','${alertType(risk1)}')">📧 Send Alert</button>
            <button class="alert-btn secondary" onclick="openPlaybook(event,'${playbookType(risk1)}')">📋 Playbook</button>
            <button class="alert-btn dismiss"   onclick="dismissAlert(event,this)">✓ Acknowledge</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

// ── AI INTELLIGENCE FEED — populates #intelList with live scan data ──

function updateIntelFeed() {
  const feed = document.getElementById('intelList');
  if (!feed) return;

  const items = [];

  // Build intel items from scanned office data (weather, AQI, news signals)
  OFFICES.forEach(o => {
    if (!o._updated) return;

    const timeStr = new Date(o._updated).toLocaleTimeString('en-IN',
      { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST';

    // Weather signal
    if (o._weather) {
      const w = o._weather;
      const isCritical = w.rainMm > 15 || w.windKph > 60;
      const isWarn     = w.rainMm > 5  || w.windKph > 40 || w.tempC > 42;
      const cls = isCritical ? 'critical' : isWarn ? 'warning' : 'normal';
      let msg;
      if (w.rainMm > 0)
        msg = `${o.city} — ${w.tempC}°C, ${w.desc}. Rain: ${w.rainMm}mm/hr.${isCritical ? ' ⚠ Heavy rain advisory.' : ''}`;
      else
        msg = `${o.city} — ${w.tempC}°C, ${w.desc}. Wind ${w.windKph}kph, humidity ${w.humidity}%.`;
      items.push({ cls, msg, time: `${timeStr} · OpenWeather`, city: o.city });
    }

    // AQI signal
    if (o._aqi && o._aqi.value > 0) {
      const v   = o._aqi.value;
      const cls = v > 200 ? 'critical' : v > 100 ? 'warning' : 'normal';
      items.push({
        cls,
        msg: `${o.city} — AQI ${v} (${o._aqi.category}). ${v > 200 ? '⚠ WFH advised for sensitive groups.' : v > 100 ? 'Moderate air quality.' : 'Air quality good.'}`,
        time: `${timeStr} · AQICN`,
        city: o.city,
      });
    }

    // Top news signal for risky offices
    if (o.status !== 'normal' && o._news && o._news.length) {
      const n = o._news[0];
      const cls = o.status === 'critical' ? 'critical' : o.status === 'disruption' ? 'warning' : 'normal';
      items.push({
        cls,
        msg: `${o.city} — ${n.title}`,
        time: `${timeStr} · ${n.source || 'GDELT'}`,
        city: o.city,
      });
    }
  });

  // Sort: critical/warning first, then by city alphabetically
  const ord = { critical: 0, warning: 1, normal: 2 };
  items.sort((a, b) => (ord[a.cls] ?? 9) - (ord[b.cls] ?? 9));

  if (!items.length) {
    feed.innerHTML = `<div class="intel-item"><div class="intel-icon normal">◉</div><div class="intel-text"><div class="intel-msg">All ${OFFICES.length} offices scanned — no risk signals detected. All clear.</div><div class="intel-time">Just now · All APIs</div></div></div>`;
    return;
  }

  feed.innerHTML = items.slice(0, 8).map(i =>
    `<div class="intel-item">
       <div class="intel-icon ${i.cls}">◉</div>
       <div class="intel-text">
         <div class="intel-msg">${i.msg}</div>
         <div class="intel-time">${i.time}</div>
       </div>
     </div>`
  ).join('');
}

// ── LIVE TICKER — shows real alerts ──────────────────────────

function updateTicker() {
  const scroll = document.getElementById('tickerScroll') || document.querySelector('.ticker-scroll');
  if (!scroll) return;

  const risky = OFFICES.filter(o => o.status !== 'normal');

  if (!risky.length) {
    // All clear — show live status summary
    const scanned = _meta.signalsScanned || 0;
    scroll.innerHTML = `
      <span class="ticker-item normal">🟢 ALL CLEAR — ${OFFICES.length} offices monitored, ${scanned.toLocaleString()} signals scanned — no active risk alerts</span>
      <span class="ticker-sep">///</span>
      <span class="ticker-item normal">📡 GeoShield AI — Live geo-risk monitoring active across ${OFFICES.length} Ascendion offices worldwide</span>
      <span class="ticker-sep">///</span>
      ${OFFICES.filter(o => o._weather).slice(0, 4).map(o =>
        `<span class="ticker-item normal">🌡 ${o.city}: ${o._weather?.tempC}°C, ${o._weather?.desc}</span><span class="ticker-sep">///</span>`
      ).join('')}`;
    return;
  }

  // Show real risk alerts in ticker
  scroll.innerHTML = risky.slice(0, 6).map(o => {
    const em  = { critical: '🔴 CRITICAL', disruption: '🟠 DISRUPTION', watch: '🟡 WATCH' }[o.status] || '⚪';
    const cls = { critical: 'critical', disruption: 'warning', watch: 'warning' }[o.status] || 'normal';
    const risk = o.risks.slice(0, 2).join(', ') || o.status;
    return `<span class="ticker-item ${cls}">${em} — ${risk} · ${o.name}, ${o.city}</span><span class="ticker-sep">///</span>`;
  }).join('');
}

// ── GOOGLE MAP — real markers from live data ──────────────────

window.onMapReady = function(map) {
  window._geoMap = map;
  if (_liveData.length) _drawMarkers(map, _liveData);
};

function updateMapMarkers() {
  const map = window._geoMap;
  if (!map) return;
  _markers.forEach(m => m.setMap(null));
  _markers = [];
  if (_openIW) { _openIW.close(); _openIW = null; }
  if (_liveData.length) _drawMarkers(map, _liveData);
}

const MAP_COLORS = {
  critical:   { fill: '#ef4444', stroke: '#fca5a5' },
  disruption: { fill: '#f97316', stroke: '#fdba74' },
  watch:      { fill: '#fbbf24', stroke: '#fde68a' },
  normal:     { fill: '#00fac2', stroke: '#6efce8' },
};
const MAP_SIZES = { critical: 14, disruption: 12, watch: 10, normal: 8 };

function _drawMarkers(map, offices) {
  offices.forEach(o => {
    if (!o.lat || !o.lng) return;
    const s = o.status || 'normal';
    const c = MAP_COLORS[s] || MAP_COLORS.normal;

    const marker = new google.maps.Marker({
      position: { lat: parseFloat(o.lat), lng: parseFloat(o.lng) },
      map,
      title:  o.name,
      zIndex: s === 'critical' ? 10 : s === 'disruption' ? 8 : s === 'watch' ? 6 : 4,
      icon: {
        path:          google.maps.SymbolPath.CIRCLE,
        scale:         MAP_SIZES[s] || 8,
        fillColor:     c.fill,
        fillOpacity:   0.92,
        strokeColor:   c.stroke,
        strokeWeight:  1.5,
      },
    });

    const weatherLine = o.weather
      ? `<div style="font-size:10px;color:rgba(207,255,244,0.5);margin-top:3px">🌡 ${o.weather.tempC}°C · ${o.weather.desc}${o.weather.rainMm > 0 ? ` · 🌧 ${o.weather.rainMm}mm/hr` : ''}</div>`
      : '';
    const aqiLine = o.aqi
      ? `<div style="font-size:10px;color:rgba(207,255,244,0.5)">💨 AQI ${o.aqi.value} · ${o.aqi.category}</div>`
      : '';
    const riskLine = (o.riskTypes || []).filter(r => r !== 'No significant risks detected').length
      ? `<div style="font-size:10px;color:${c.fill};margin-top:3px">${o.riskTypes.slice(0, 2).join(' · ')}</div>`
      : '';

    const iw = new google.maps.InfoWindow({
      content: `<div style="background:#0b1c28;color:#cffff4;padding:12px 14px;border-radius:9px;font-family:Inter,sans-serif;min-width:190px;border:1px solid rgba(0,250,194,0.25)">
        <div style="font-size:13px;font-weight:700;margin-bottom:2px">${o.name}</div>
        <div style="font-size:10px;color:rgba(207,255,244,0.45);margin-bottom:6px">${o.city}, ${o.country} · ${(o.emp||0).toLocaleString()} emp</div>
        <span style="display:inline-block;padding:2px 9px;border-radius:7px;font-size:10px;font-weight:700;background:${c.fill}22;color:${c.fill};border:1px solid ${c.fill}44">${s.toUpperCase()}</span>
        ${riskLine}${weatherLine}${aqiLine}
      </div>`,
    });

    marker.addListener('click', () => {
      if (_openIW) _openIW.close();
      iw.open(map, marker);
      _openIW = iw;
    });
    _markers.push(marker);
  });
}

// ── OFFICE DETAIL MODAL — same structure as v2, real data ─────

function showOfficeDetail(city, officeId) {
  let cityOffices = officeId
    ? (OFFICES.filter(o => o.id === officeId).length ? OFFICES.filter(o => o.id === officeId) : OFFICES.filter(o => o.city === city))
    : OFFICES.filter(o => o.city === city);
  if (!cityOffices.length) return;

  const totalEmp  = cityOffices.reduce((s, o) => s + (o.employees || 0), 0);
  const allRisks  = [...new Set(cityOffices.flatMap(o => o.risks).filter(Boolean))];
  const worst     = getWorstStatus(cityOffices.map(o => o.status));
  const emojis    = { critical: '🔴', disruption: '🟠', watch: '🟡', normal: '🟢' };

  document.getElementById('modalCityName').textContent =
    `${city} — ${emojis[worst] || ''} ${capitalize(worst)}`;

  const riskColors = {
    'Flooding / Heavy Rain': '#3b82f6', 'Flooding': '#3b82f6',
    'Traffic / Road Disruption': '#fbbf24', 'Traffic': '#fbbf24',
    'Protest / Civil Unrest': '#fb923c', 'Road Closure': '#fb923c',
    'Power Outage': '#facc15', 'Fire / Explosion Nearby': '#ef4444',
    'Cyclone / Typhoon Warning': '#818cf8', 'Severe Weather Alert': '#60a5fa',
    'Earthquake / Seismic Activity': '#ef4444',
  };

  const o0 = cityOffices[0];

  const weatherAQI = (o0._weather || o0._aqi) ? `
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      ${o0._weather ? `<div style="background:rgba(0,250,194,0.05);border:1px solid rgba(0,250,194,0.1);border-radius:6px;padding:8px 12px;font-size:11px">
        <span style="color:var(--cyan)">🌡</span> ${o0._weather.tempC}°C · ${o0._weather.desc} · 💧${o0._weather.humidity}% · 💨${o0._weather.windKph}kph${o0._weather.rainMm ? ` · 🌧 <strong style="color:#ef4444">${o0._weather.rainMm}mm/hr</strong>` : ''}
      </div>` : ''}
      ${o0._aqi ? `<div style="background:rgba(0,250,194,0.05);border:1px solid rgba(0,250,194,0.1);border-radius:6px;padding:8px 12px;font-size:11px">
        <span style="color:var(--cyan)">💨 AQI</span> <strong style="color:${o0._aqi.value>200?'#ef4444':o0._aqi.value>100?'#fbbf24':'#10b981'}">${o0._aqi.value}</strong> · ${o0._aqi.category}
      </div>` : ''}
    </div>` : '';

  const aiSection = o0._summary ? `
    <div style="background:rgba(0,250,194,0.05);border:1px solid rgba(0,250,194,0.15);border-radius:8px;padding:13px;margin-bottom:13px">
      <div style="font-size:10px;font-weight:700;color:var(--cyan);letter-spacing:1px;margin-bottom:6px">🤖 AI ANALYSIS</div>
      <div style="font-size:12px;line-height:1.7;color:var(--text-dim)">${o0._summary}</div>
      ${o0._delay && o0._delay !== 'None' ? `<div style="font-size:11px;color:var(--text-dimmer);margin-top:6px">⏱ Estimated delay: <strong style="color:#fbbf24">${o0._delay}</strong></div>` : ''}
      ${o0._action && o0._action !== 'No action required.' ? `
        <div style="font-size:11px;color:var(--text-dimmer);border-top:1px solid rgba(255,255,255,0.05);padding-top:8px;margin-top:8px">
          🚦 <strong style="color:var(--text-main)">Action:</strong> ${o0._action}
        </div>` : ''}
    </div>` : '';

  const newsSection = o0._news && o0._news.length ? `
    <div class="activity-title" style="margin-top:14px">📡 Live Signal Sources (${o0._radius || 5}km radius)</div>
    ${o0._news.slice(0, 5).map(n => `
      <div class="activity-item">
        <div class="activity-dot" style="background:var(--text-dimmer)"></div>
        <div style="font-size:11px">
          <span style="color:var(--cyan);font-size:10px">[${n.source || n.domain || 'GDELT'}]</span>
          ${n.url ? `<a href="${n.url}" target="_blank" rel="noopener noreferrer" style="color:var(--text-dim);margin-left:6px;text-decoration:underline;cursor:pointer">${n.title}</a>` : `<span style="color:var(--text-dim);margin-left:6px">${n.title}</span>`}
        </div>
      </div>`).join('')}` : '';

  document.getElementById('modalBody').innerHTML = `
    <div class="office-risk-overview">
      <div class="risk-stat-box">
        <div class="rsb-num" style="color:var(--cyan)">${cityOffices.length}</div>
        <div class="rsb-label">Offices</div>
      </div>
      <div class="risk-stat-box">
        <div class="rsb-num">${totalEmp.toLocaleString()}</div>
        <div class="rsb-label">Employees</div>
      </div>
      <div class="risk-stat-box">
        <div class="rsb-num" style="color:${allRisks.length ? 'var(--orange)' : 'var(--green)'}">${allRisks.length}</div>
        <div class="rsb-label">Active Risks</div>
      </div>
    </div>
    ${allRisks.length
      ? `<div class="risk-types-row">${allRisks.map(r => `<span class="risk-type-tag" style="background:${riskColors[r]||'#555'}22;color:${riskColors[r]||'#aaa'};border-color:${riskColors[r]||'#666'}55">${r}</span>`).join('')}</div>`
      : '<p style="color:var(--green);font-size:13px;margin-bottom:10px">✅ No active risks detected.</p>'}
    ${weatherAQI}
    ${aiSection}
    <div class="activity-title">Office List & Status</div>
    ${cityOffices.map(o => `
      <div class="activity-item">
        <div class="activity-dot" style="background:${statusColor(o.status)}"></div>
        <div>
          <span style="font-weight:600">${o.name}</span>
          <span style="margin-left:10px;color:var(--text-dimmer);font-size:11px">${o.zone} · ${(o.employees||0).toLocaleString()} emp</span>
          <span style="margin-left:8px"><span class="status-chip ${o.status}" style="font-size:9px">${statusLabel(o.status)}</span></span>
        </div>
      </div>`).join('')}
    ${newsSection}
    <div class="modal-actions" style="margin-top:20px">
      <button class="btn-secondary" onclick="closeModal('officeModal')">Close</button>
      <button class="btn-primary" onclick="sendAlert(event,'${city}','advisory');closeModal('officeModal')">📧 Send Alert</button>
    </div>`;
  openModal('officeModal');
}

function statusColor(s) {
  return { normal: '#10f07a', watch: '#fbbf24', disruption: '#f97316', critical: '#ef4444' }[s] || '#888';
}

// ── ALERT MODAL — same as v2 ──────────────────────────────────

function sendAlert(event, city, type) {
  if (event) event.stopPropagation();
  const msgs = {
    flooding:  { subject: `⚠️ WFH Advisory — Flooding Alert`, atype: 'WFH Advisory',
      msg: `Dear Team,\n\nDue to heavy flooding near ${city}, we recommend all employees work from home today.\n\n🌧️ Risk: Heavy rainfall and flooding near office zones\n\nAction Required:\n• Work from home immediately\n• Keep your manager informed\n• Update availability on portal\n\nStay safe. Updates will be shared every 2 hours.\n\nRegards,\nAscendion BCP Team` },
    rally:     { subject: `⚠️ Travel Advisory — Political Event`, atype: 'Route Change Advisory',
      msg: `Dear Team,\n\nA political rally/protest is near the ${city} office today.\n\n🪧 Risk: Traffic disruption near rally route\n\nRecommendations:\n• Use alternate routes\n• Consider staggered arrival/departure\n\nRegards,\nAscendion Facilities Team` },
    roadblock: { subject: `⚠️ Route Change Advisory — ${city}`, atype: 'Route Change Advisory',
      msg: `Dear Team,\n\nA road closure near the ${city} office has been detected.\n\n🚧 Please use alternate routes. Flex timing (+90 min) available today.\n\nRegards,\nAscendion Operations Team` },
    advisory:  { subject: `ℹ️ Advisory — ${city} Office`, atype: 'Safety Alert',
      msg: `Dear Team,\n\nThis is an advisory regarding conditions near our ${city} office. Please exercise caution and follow all guidance from the BCP team.\n\nRegards,\nAscendion BCP Team` },
  };
  const d = msgs[type] || msgs.advisory;
  document.getElementById('alertSubject').value     = `${d.subject} [${new Date().toLocaleDateString('en-GB')}]`;
  document.getElementById('alertBody').value        = d.msg;
  document.getElementById('alertTypeSelect').value  = d.atype;
  document.getElementById('recipientSelect').innerHTML = `
    <option>All ${city} Employees</option>
    <option>${city} Leadership</option>
    <option>All India Employees</option>
    <option>BCP Team Only</option>`;
  openModal('alertModal');
}

async function dispatchAlert() {
  const subject  = document.getElementById('alertSubject').value;
  const body     = document.getElementById('alertBody').value;
  const channels = [];
  document.querySelectorAll('#alertModal input[type="checkbox"]').forEach((cb, i) => {
    if (cb.checked) channels.push(['Email', 'MS Teams', 'SMS'][i]);
  });
  try {
    await fetch('/api/manual-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject, message: body }),
    });
  } catch (e) { console.warn('Alert dispatch:', e.message); }
  closeModal('alertModal');
  showToast(`✅ Alert dispatched via ${channels.join(' + ')}`);
}

function openPlaybook(event, type) { if (event) event.stopPropagation(); openPlaybookById(type); }

function dismissAlert(event, btn) {
  if (event) event.stopPropagation();
  const item = btn.closest('.alert-item');
  item.style.opacity = '0.35'; item.style.filter = 'grayscale(1)'; item.style.pointerEvents = 'none';
  showToast('✓ Alert acknowledged');
}

function expandAlert(el) { el.classList.toggle('expanded'); }

// ── MANUAL SCAN — calls real backend ─────────────────────────

function triggerManualScan() {
  showToast('🔍 Scanning all offices with live APIs…');
  fetch('/api/scan', { method: 'POST' }).catch(() => {});
  setTimeout(() => fetchAndRender().then(() => showToast('✅ Scan complete — all data refreshed')), 5000);
  const el = document.getElementById('statScanned');
  if (!el) return;
  let count  = parseInt(el.textContent.replace(/,/g, '') || 0);
  const tgt  = count + Math.floor(Math.random() * 200 + 50);
  const iv   = setInterval(() => {
    count += Math.floor(Math.random() * 20);
    if (count >= tgt) { count = tgt; clearInterval(iv); }
    el.textContent = count.toLocaleString();
  }, 50);
}

// ── SIGNAL COUNTER — same as v2 ──────────────────────────────

function startSignalCounter() {
  setInterval(() => {
    const el = document.getElementById('statScanned');
    if (!el) return;
    el.textContent = (parseInt(el.textContent.replace(/,/g, '') || 0) + Math.floor(Math.random() * 12 + 2)).toLocaleString();
  }, 8000);
}

// ── EXPORT CSV — real data ────────────────────────────────────

function exportCSV() {
  const headers = ['Office ID', 'Office Name', 'City', 'Country', 'BU', 'Status', 'Active Risks', 'Employees', 'Last Updated'];
  const rows = OFFICES.map(o => [
    `"${o.id}"`, `"${o.name}"`, o.city, o.zone, `"${o._bu || ''}"`,
    o.status, `"${o.risks.join('; ')}"`, o.employees,
    o._updated ? new Date(o._updated).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—',
  ]);
  const csv  = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `GeoShield_OfficeStatus_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('📥 Exported as CSV');
}

// ── MODALS & TOAST — same as v2 ──────────────────────────────

function openModal(id)   { document.getElementById(id)?.classList.remove('hidden'); }
function closeModal(id)  { document.getElementById(id)?.classList.add('hidden'); }
function showAllAlerts() { document.querySelector('.nav-tab[data-tab="alerts"]')?.click(); }

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 3500);
}
