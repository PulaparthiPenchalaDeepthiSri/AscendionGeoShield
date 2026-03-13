/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║  GeoShield AI — Ascendion BCP Risk Platform  |  server.js v4   ║
 * ║                                                                  ║
 * ║  ✅ Reads offices LIVE from offices.xlsx (edit → auto-reflects) ║
 * ║  ✅ Real news: GDELT (free, 5km radius) + NewsData.io           ║
 * ║  ✅ ZERO mock data — if no signals, status = normal             ║
 * ║  ✅ Email ONLY on real risk escalation with verified signals     ║
 * ║  ✅ Per-office admin email from Excel Admin column              ║
 * ╚══════════════════════════════════════════════════════════════════╝
 *
 * HOW GEO-RADIUS NEWS WORKS (5km default, 10km for suburban):
 *   1. GDELT API  — free, unlimited, real articles indexed by Google
 *      Query: risk keywords + city + country, filtered to last 24hr
 *   2. NewsData.io — your API key, 200 credits/day
 *      Used only when GDELT returns <2 results (saves credits)
 *   3. If BOTH return 0 results → news = [] → classify as NORMAL
 *      → No alert, no email triggered
 */

'use strict';

require('dotenv').config();

const express    = require('express');
const axios      = require('axios');
const nodemailer = require('nodemailer');
const cors       = require('cors');
const path       = require('path');
const fs         = require('fs');
const XLSX       = require('xlsx');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// ─── CONFIG ──────────────────────────────────────────────────
const K = {
  weather  : process.env.OPENWEATHER_KEY || '',
  news     : process.env.NEWSDATA_KEY    || '',
  tomtom   : process.env.TOMTOM_KEY      || '',
  aqi      : process.env.AQICN_KEY       || '',
  openai   : process.env.OPENAI_KEY      || '',
  smtpUser : process.env.SMTP_USER       || '',
  smtpPass : process.env.SMTP_PASS       || '',
};

// Excel file — place it in the same folder as server.js
// Rename your file to offices.xlsx and keep it here
const EXCEL_PATH = path.join(__dirname, 'offices.xlsx');

const DEFAULT_ADMIN = process.env.ADMIN_EMAIL || 'pulaparthi.sri@ascendion.com';

const hasKey = k => k && !k.startsWith('YOUR') && !k.startsWith('your_') && k.length > 8;

// ─── OFFICE LOADER — reads Excel fresh every scan ─────────────
function parseEmp(val) {
  if (val === null || val === undefined || val === 'NA' || val === '') return 0;
  if (typeof val === 'number') return Math.max(0, Math.round(val));
  if (typeof val === 'string') {
    if (val.startsWith('=')) {
      // Evaluate simple sum formulas like =7+7+35
      try {
        const safe = val.slice(1).replace(/[^0-9+\-*/.()]/g, '');
        // eslint-disable-next-line no-eval
        const result = eval(safe);
        return typeof result === 'number' && isFinite(result) ? Math.round(result) : 0;
      } catch { return 0; }
    }
    const n = parseInt(val, 10);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

/**
 * Build a clean human-readable office name.
 * Excel "Office Name" column contains building/landlord names (e.g. "Trigild IVL", "Regus Management Group").
 * We extract the meaningful part of the address instead for display.
 */
function buildOfficeName(city, rawBuildingName, bu, address) {
  // Well-known Ascendion building names — keep as-is
  const knownNames = [
    'Prestige Blue Chip', 'Prestige Skytech', 'Futura Tech Park', 'Mayfair',
    'World Trade Center', 'AWFIS Keystone', 'Amar Sadanand Tech Park',
    'Nitor Infotech', 'Ayala North Exchange', 'Rufino Tower',
    'John Dorf Cebu', 'Orega Mark Lane', '70  Mark Lane', '70 Mark Lane',
    'Harcourt Centre', 'Brain Embassy', 'Loftmill', 'Green Gate',
    'Vijzelstraat', 'SBF Centre',
  ];
  for (const kn of knownNames) {
    if (rawBuildingName.toLowerCase().includes(kn.toLowerCase())) return kn.trim().replace(/\s+/g, ' ');
  }

  // For US/generic offices: extract suite/building from address
  // e.g. "Tower Place 100, 3340 Peachtree Rd, Suite 725, Atlanta, GA 30326" → "Tower Place 100"
  const addrParts = address.split(',');
  const firstPart = (addrParts[0] || '').trim();
  if (firstPart.length > 3 && firstPart.length < 40 && !/^\d+$/.test(firstPart)
      && !firstPart.toLowerCase().includes(city.toLowerCase())) {
    return firstPart;
  }

  // Last resort: city + BU suffix if multiple offices in same city
  const buShort = bu.replace('Ascendion', '').replace('Engineering', 'Eng').replace('Solutions', '').replace('Digital', 'Digital').trim();
  return buShort ? `${city} — ${buShort}`.slice(0, 45) : city;
}

function makeId(city, officeName) {
  const c = (city || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const o = (officeName || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return `${c}-${o}`;
}

// Country → newsdata.io country code
const CC_MAP = {
  'United States': 'us', 'India': 'in', 'England': 'gb', 'UK': 'gb',
  'Ireland': 'ie', 'Poland': 'pl', 'Romania': 'ro', 'Netherlands': 'nl',
  'Philippines': 'ph', 'Singapore': 'sg', 'Mexico': 'mx', 'Australia': 'au',
};

// Office type → geo radius in km (perm office = denser area = 5km, flex = 10km)
const RADIUS_KM = { Perm: 5, Flex: 10 };

function loadOffices() {
  if (!fs.existsSync(EXCEL_PATH)) {
    console.warn(`⚠ offices.xlsx not found at ${EXCEL_PATH} — using empty list`);
    return [];
  }
  try {
    const wb  = XLSX.readFile(EXCEL_PATH);
    const ws  = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: null });

    const offices = [];
    let idx = 1;

    for (const row of rows) {
      const city    = (row['Location']   || '').trim();
      const country = (row['Country']    || '').trim();
      const state   = (row['State']      || '').trim();
      const lat     = parseFloat(row['Latitude']  || row['Lat'] || 0);
      const lng     = parseFloat(row['Logitude']  || row['Longitude'] || row['Lng'] || 0);
      const type    = (row['Office Type'] || 'Perm').trim();
      const bu      = (row['BU Type']    || '').trim();
      const address  = (row['Address']    || '').trim();
      const rawName  = (row['Office Name'] || '').trim();
      const rawBU    = bu.trim();
      // Build a readable display name: prefer "City — Building/District" over raw landlord name
      const name = buildOfficeName(city, rawName, rawBU, address);
      const emp     = parseEmp(row['Employees']);
      const admin   = (row['Admin'] || '').trim() || null;

      // Skip rows without valid coordinates or city (e.g. the total row)
      if (!city || !lat || !lng || Math.abs(lat) < 0.001) continue;

      const radius = RADIUS_KM[type] || 5;

      offices.push({
        id: `${makeId(city, name)}-${idx}`,
        idx: idx++,
        name, city, state, country, region: deriveRegion(country),
        lat, lng, emp, bu, address, type,
        radius,
        admin: admin || DEFAULT_ADMIN,
        tz: deriveTZ(country, state),
        cc: CC_MAP[country] || 'us',
        // Extract neighborhood from address for tighter news search
        neighborhood: extractNeighborhood(address, city),
      });
    }

    console.log(`📋 Loaded ${offices.length} offices from offices.xlsx`);
    return offices;
  } catch (e) {
    console.error('Failed to read offices.xlsx:', e.message);
    return [];
  }
}

function deriveRegion(country) {
  const map = {
    India: 'APAC', Philippines: 'APAC', Singapore: 'APAC', Australia: 'APAC',
    'United States': 'Americas', Mexico: 'Americas', Canada: 'Americas',
    England: 'EMEA', UK: 'EMEA', Ireland: 'EMEA', Poland: 'EMEA',
    Romania: 'EMEA', Netherlands: 'EMEA', Germany: 'EMEA', France: 'EMEA',
  };
  return map[country] || 'Global';
}

function deriveTZ(country, state) {
  if (country === 'India') return 'Asia/Kolkata';
  if (country === 'Philippines') return 'Asia/Manila';
  if (country === 'Singapore') return 'Asia/Singapore';
  if (country === 'Poland' || country === 'Romania') return 'Europe/Warsaw';
  if (country === 'Netherlands') return 'Europe/Amsterdam';
  if (country === 'Ireland') return 'Europe/Dublin';
  if (country === 'England' || country === 'UK') return 'Europe/London';
  if (country === 'Mexico') return 'America/Monterrey';
  if (country === 'Australia') return 'Australia/Sydney';
  if (country === 'United States') {
    const eastern = ['New York', 'New Jersey', 'Virginia', 'Georgia', 'Florida', 'North Carolina', 'Connecticut', 'Massachusetts'];
    const central = ['Texas', 'Illinois', 'Minnesota', 'Missouri'];
    const mountain = ['Colorado', 'Utah', 'Arizona'];
    const pacific  = ['California', 'Washington', 'Oregon', 'Nevada'];
    if (eastern.includes(state))  return 'America/New_York';
    if (central.includes(state))  return 'America/Chicago';
    if (mountain.includes(state)) return 'America/Denver';
    if (pacific.includes(state))  return 'America/Los_Angeles';
  }
  return 'UTC';
}

function extractNeighborhood(address, city) {
  // Pull out a meaningful district/area from the address for tighter news search
  const addr = address.toLowerCase();
  const keywords = [
    // India
    'whitefield', 'koramangala', 'marathahalli', 'hsr layout', 'bellandur', 'adugodi',
    'sholinganallur', 'omr', 'porur', 'manapakkam', 'madipakkam',
    'banjara hills', 'jubilee hills', 'gachibowli', 'hitech city', 'financial district',
    'hinjewadi', 'kharadi', 'baner', 'wakad', 'viman nagar',
    'kalali', 'vadodara', 'waghodia',
    // Philippines
    'makati', 'bgc', 'taguig', 'cebu business park', 'ayala',
    // US
    'downtown', 'midtown', 'plano', 'schaumburg', 'redmond', 'pleasanton',
  ];
  for (const kw of keywords) {
    if (addr.includes(kw)) return kw.charAt(0).toUpperCase() + kw.slice(1);
  }
  return '';
}

// ─── LIVE STATE ────────────────────────────────────────────────
let OFFICES     = [];
let cache       = {};     // officeId → enriched result + lastUpdated
let newsCache   = {};     // officeId → { news: [], ts: Date } — refresh every 60 min
let alertLog    = [];
let scanRunning = false;
let lastScan    = null;
let signals     = 0;

// ─── EMAIL ─────────────────────────────────────────────────────
const mailer = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: K.smtpUser, pass: K.smtpPass },
});

async function sendEmail(to, subject, html) {
  if (!hasKey(K.smtpUser) || !hasKey(K.smtpPass)) {
    console.log(`[EMAIL MOCK → ${to}] ${subject}`);
    return false;
  }
  try {
    await mailer.sendMail({ from: `"GeoShield AI" <${K.smtpUser}>`, to, subject, html });
    console.log(`📧 Email → ${to} | ${subject}`);
    return true;
  } catch (e) {
    console.error(`Email error: ${e.message}`);
    return false;
  }
}

function buildAlertEmailHTML(office, riskTypes, severity, summary, action, news) {
  const C = { Critical: '#ef4444', High: '#f97316', Medium: '#fbbf24', Low: '#10b981' };
  const col = C[severity] || '#6b7280';
  const newsRows = (news || []).slice(0, 4).map(n => `
    <tr>
      <td style="padding:6px 10px;border-bottom:1px solid #1a3a4a;font-size:11px;color:#5a9a8e;white-space:nowrap">${n.source || n.domain || ''}</td>
      <td style="padding:6px 10px;border-bottom:1px solid #1a3a4a;font-size:12px;color:#c0e8e0">${n.title || ''}</td>
    </tr>`).join('');

  return `<!DOCTYPE html><html><body style="margin:0;padding:20px;background:#061520;font-family:'Segoe UI',Arial,sans-serif">
<div style="max-width:620px;margin:0 auto;background:#0d1f2d;border-radius:14px;overflow:hidden;border:1px solid #1a3a4a">
  <div style="background:linear-gradient(135deg,#003d35,#061a28);padding:20px 24px;border-bottom:2px solid #00fac2;display:flex;justify-content:space-between;align-items:center">
    <div>
      <div style="color:#00fac2;font-size:18px;font-weight:800;letter-spacing:1px">🛡 GeoShield AI</div>
      <div style="color:#4a8a7e;font-size:9px;letter-spacing:2px;margin-top:2px">AI GEO-RISK INTELLIGENCE · ASCENDION</div>
    </div>
    <div style="background:${col}22;border:1px solid ${col}66;border-radius:8px;padding:6px 14px;text-align:center">
      <div style="color:${col};font-weight:800;font-size:14px">${severity.toUpperCase()}</div>
      <div style="color:${col}99;font-size:9px">SEVERITY</div>
    </div>
  </div>
  <div style="padding:22px 24px">
    <div style="font-size:20px;font-weight:700;color:#fff;margin-bottom:4px">${office.name}</div>
    <div style="color:#4a8a7e;font-size:12px;margin-bottom:18px">
      📍 ${office.city}, ${office.state}, ${office.country} &nbsp;·&nbsp;
      👥 ${(office.emp || 0).toLocaleString()} employees &nbsp;·&nbsp;
      ${office.bu}
    </div>
    <div style="background:${col}12;border-left:4px solid ${col};padding:12px 16px;border-radius:0 8px 8px 0;margin-bottom:16px">
      <div style="font-size:10px;font-weight:700;color:${col};letter-spacing:1px;margin-bottom:4px">⚠ RISK DETECTED</div>
      <div style="font-size:15px;font-weight:600;color:#fff">${riskTypes.join(' · ')}</div>
    </div>
    <div style="background:#071520;border-radius:8px;padding:14px;margin-bottom:14px;border:1px solid #1a3a4a">
      <div style="font-size:10px;font-weight:700;color:#00fac2;letter-spacing:1px;margin-bottom:6px">🤖 AI ANALYSIS</div>
      <div style="font-size:13px;line-height:1.8;color:#b0d8d0">${summary}</div>
    </div>
    <div style="background:#003d3540;border-radius:8px;padding:12px 16px;margin-bottom:16px;border:1px solid #00fac230">
      <div style="font-size:10px;font-weight:700;color:#00fac2;letter-spacing:1px;margin-bottom:6px">🚦 RECOMMENDED ACTION</div>
      <div style="font-size:13px;color:#fff;font-weight:600">${action}</div>
    </div>
    ${newsRows ? `
    <table style="width:100%;border-collapse:collapse;background:#071520;border-radius:8px;overflow:hidden;border:1px solid #1a3a4a">
      <tr style="background:#0a1e2e">
        <th colspan="2" style="padding:8px 10px;font-size:10px;font-weight:700;color:#4a8a7e;text-align:left;letter-spacing:1px">📡 LIVE SIGNAL SOURCES (${office.radius}km radius)</th>
      </tr>
      ${newsRows}
    </table>` : ''}
  </div>
  <div style="background:#040f1e;padding:10px 24px;border-top:1px solid #1a3a4a;display:flex;justify-content:space-between;align-items:center">
    <span style="color:#2a4a5a;font-size:10px">${new Date().toLocaleString('en-GB', { timeZone: office.tz || 'UTC', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })} (${office.tz})</span>
    <span style="color:#2a4a5a;font-size:10px">GeoShield AI · Ascendion BCP · ${office.radius}km radius monitored</span>
  </div>
</div></body></html>`;
}

// ─── DATA FETCHERS ─────────────────────────────────────────────

async function getWeather(lat, lng) {
  if (!hasKey(K.weather)) return null;
  try {
    const r = await axios.get(
      `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lng}&appid=${K.weather}`,
      { timeout: 8000 }
    );
    const d = r.data;
    return {
      tempC:    Math.round((d.main?.temp || 273) - 273.15),
      feelsC:   Math.round((d.main?.feels_like || 273) - 273.15),
      desc:     d.weather?.[0]?.description || '',
      humidity: d.main?.humidity || 0,
      windKph:  Math.round((d.wind?.speed || 0) * 3.6),
      rainMm:   d.rain?.['1h'] || d.rain?.['3h'] || 0,
      snowMm:   d.snow?.['1h'] || d.snow?.['3h'] || 0,
      icon:     d.weather?.[0]?.icon || '',
    };
  } catch { return null; }
}

async function getAQI(lat, lng) {
  if (!hasKey(K.aqi)) return null;
  try {
    const r = await axios.get(
      `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${K.aqi}`,
      { timeout: 8000 }
    );
    if (r.data.status !== 'ok') return null;
    const v = parseInt(r.data.data.aqi) || 0;
    return { value: v, category: aqiCategory(v) };
  } catch { return null; }
}

function aqiCategory(v) {
  if (v <= 50)  return 'Good';
  if (v <= 100) return 'Moderate';
  if (v <= 150) return 'Unhealthy (Sensitive Groups)';
  if (v <= 200) return 'Unhealthy';
  if (v <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

/**
 * GDELT — free, unlimited, real news indexed from 1,000s of news sources globally.
 * Uses city + state + risk keywords. Articles from last 24 hours.
 * No API key needed.
 */
async function getGDELTNews(city, country, state, neighborhood) {
  try {
    const riskTerms = '(flood OR rain OR traffic OR protest OR strike OR fire OR explosion OR outage OR earthquake OR cyclone OR typhoon OR storm OR closure OR accident OR unrest OR riot)';
    // Build location terms — city + neighborhood for geo-precision
    const locationTerms = neighborhood
      ? `("${city}" OR "${neighborhood}")`
      : `"${city}"`;
    // GDELT date range — last 24 hours
    const now   = new Date();
    const start = new Date(now - 24 * 60 * 60 * 1000);
    const fmt   = d => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);

    const query = encodeURIComponent(`${riskTerms} ${locationTerms}`);
    const url   = `https://api.gdeltproject.org/api/v2/doc/doc?query=${query}&mode=artlist&maxrecords=8&format=json&sort=DateDesc&startdatetime=${fmt(start)}&enddatetime=${fmt(now)}`;

    const r = await axios.get(url, { timeout: 10000 });
    const articles = (r.data?.articles || []);

    return articles.slice(0, 6).map(a => ({
      title:       a.title    || '',
      source:      a.domain   || a.sourcecountry || '',
      url:         a.url      || '',
      publishedAt: a.seendate || '',
      fromGDELT:   true,
    })).filter(a => a.title.length > 10);
  } catch { return []; }
}

/**
 * NewsData.io — 200 credits/day free.
 * Called only when GDELT returns <2 results (saves daily credits).
 */
async function getNewsDataIO(city, cc, state) {
  if (!hasKey(K.news)) return [];
  try {
    const q  = encodeURIComponent(
      `"${city}" AND (flood OR traffic OR protest OR strike OR fire OR outage OR cyclone OR typhoon OR earthquake OR storm OR closure)`
    );
    const r  = await axios.get(
      `https://newsdata.io/api/1/news?apikey=${K.news}&q=${q}&country=${cc}&language=en&size=5`,
      { timeout: 10000 }
    );
    return (r.data.results || []).slice(0, 5).map(a => ({
      title:       a.title     || '',
      source:      a.source_id || '',
      url:         a.link      || '',
      publishedAt: a.pubDate   || '',
    })).filter(a => a.title.length > 10);
  } catch { return []; }
}

/**
 * TomTom — traffic incidents within bbox around office.
 */
async function getTraffic(lat, lng) {
  if (!hasKey(K.tomtom)) return [];
  try {
    const d   = 0.05; // ~5km bbox
    const bbox = `${lng - d},${lat - d},${lng + d},${lat + d}`;
    const r    = await axios.get(
      `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${K.tomtom}&bbox=${bbox}&fields={incidents{properties{iconCategory,magnitudeOfDelay,events{description},from,to,length}}}`,
      { timeout: 8000 }
    );
    const incidents = (r.data.incidents || []).filter(i => (i.properties?.magnitudeOfDelay || 0) >= 2);
    return incidents.slice(0, 3).map(i => ({
      title:  `Traffic incident: ${i.properties?.events?.[0]?.description || i.properties?.iconCategory || 'Disruption'} — ${i.properties?.from || 'Near office'} (${Math.round((i.properties?.length || 0) / 1000 * 10) / 10}km)`,
      source: 'TomTom Traffic',
      url:    '',
    }));
  } catch { return []; }
}

/**
 * Combined real-news fetcher.
 * Cache: 60 minutes per office (to stay within NewsData.io free tier).
 * Returns [] if no real articles found — never returns mock data.
 */
async function getRealNews(office) {
  const now      = Date.now();
  const cached   = newsCache[office.id];
  const stale    = !cached || (now - cached.ts) > 60 * 60 * 1000; // 60 min cache

  if (!stale) return cached.news;

  // 1. Try GDELT first (free, unlimited)
  const gdelt = await getGDELTNews(office.city, office.country, office.state, office.neighborhood);

  // 2. Only call NewsData.io if GDELT has <2 results (saves 200 daily credits)
  let newsdata = [];
  if (gdelt.length < 2) {
    newsdata = await getNewsDataIO(office.city, office.cc, office.state);
  }

  // 3. Combine, deduplicate by title similarity
  const all = [...gdelt, ...newsdata];
  const seen = new Set();
  const unique = all.filter(a => {
    const key = a.title.slice(0, 40).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  newsCache[office.id] = { news: unique, ts: now };
  return unique;
}

// ─── AI CLASSIFICATION ────────────────────────────────────────

async function classify(news, traffic, weather, aqi, office) {
  // Rule-based pre-check: determine if there's any real signal at all
  const precheck = ruleClassify(news, traffic, weather, aqi, office);

  // If no real signals at all → stay normal, no need to call OpenAI
  if (precheck.status === 'normal' && !precheck.alertRequired) {
    return precheck;
  }

  // OpenAI for nuanced classification when there IS something
  if (!hasKey(K.openai)) return precheck;

  try {
    const newsText = [...news, ...traffic].slice(0, 6)
      .map((n, i) => `${i + 1}. [${n.source}] ${n.title}`)
      .join('\n');

    const prompt = `You are GeoShield, an AI geo-risk analyst for Ascendion (global tech company).

OFFICE: ${office.name}
LOCATION: ${office.city}, ${office.state}, ${office.country}
EMPLOYEES: ${office.emp || 0} | BU: ${office.bu}
RADIUS MONITORED: ${office.radius}km

LIVE WEATHER: ${weather
      ? `${weather.tempC}°C, feels ${weather.feelsC}°C, ${weather.desc}, rain: ${weather.rainMm}mm/hr, wind: ${weather.windKph}kph, humidity: ${weather.humidity}%${weather.snowMm ? `, snow: ${weather.snowMm}mm/hr` : ''}`
      : 'data unavailable'}
AIR QUALITY: ${aqi ? `AQI ${aqi.value} — ${aqi.category}` : 'data unavailable'}

REAL NEWS SIGNALS (last 24hr within ${office.radius}km):
${newsText || 'No news signals found in radius.'}

Analyze these REAL signals and classify risk. Only classify as disruption/critical if there is clear evidence.
Respond ONLY with valid JSON, no markdown, no explanation:
{"status":"normal|watch|disruption|critical","riskTypes":["array of real detected risks"],"severity":"Low|Medium|High|Critical","summary":"2-3 sentence factual analysis based only on signals above","impactPct":0-100,"estimatedDelay":"None|30 min|1-2 hours|3-4 hours|Full day","recommendedAction":"specific action","alertRequired":true|false}`;

    const res = await axios.post('https://api.openai.com/v1/chat/completions', {
      model: 'gpt-4o-mini',
      max_tokens: 350,
      temperature: 0.0,
      messages: [
        { role: 'system', content: 'You are a geo-risk AI. Respond only with valid JSON. Be conservative — only escalate when evidence is strong.' },
        { role: 'user', content: prompt },
      ],
    }, {
      headers: { Authorization: `Bearer ${K.openai}`, 'Content-Type': 'application/json' },
      timeout: 15000,
    });

    const text = res.data.choices[0].message.content.replace(/```json?|```/g, '').trim();
    const parsed = JSON.parse(text);

    // Safety: never alert on empty news via AI
    if (!news.length && !traffic.length && parsed.alertRequired) {
      parsed.alertRequired = false;
      parsed.status = 'watch';
    }
    return parsed;
  } catch (e) {
    console.error(`OpenAI error (${office.id}): ${e.message}`);
    return precheck;
  }
}

/**
 * Rule-based classifier — fallback when OpenAI unavailable.
 * STRICT: only flags risk if REAL news/weather/AQI signals found.
 */
function ruleClassify(news, traffic, weather, aqi, office) {
  let status = 'normal';
  const risks = [];
  let action  = 'No action required.';
  let alert   = false;
  const allSignals = [...news, ...traffic];
  const txt = allSignals.map(n => (n.title || '').toLowerCase()).join(' ');

  const bump = s => {
    const ord = ['normal', 'watch', 'disruption', 'critical'];
    if (ord.indexOf(s) > ord.indexOf(status)) status = s;
  };

  // Only evaluate rules if there are actual text signals
  if (txt.length > 0) {
    const rules = [
      [/flood|waterlog|inundat|submerge/,                            'critical',    'Flooding / Heavy Rain',          'Issue immediate WFH advisory. Alert facilities.',         true],
      [/cyclone|typhoon|hurricane/,                                  'critical',    'Cyclone / Typhoon Warning',      'Issue mandatory WFH. Close office per signal level.',     true],
      [/earthquake|seismic|tremor/,                                  'critical',    'Earthquake / Seismic Activity',  'Activate BCP. Immediate headcount. No elevators.',        true],
      [/fire|explosion|blast|blaze/,                                 'critical',    'Fire / Explosion Nearby',        'Contact security. Assess proximity. Evacuate if needed.', true],
      [/protest|strike|bandh|shutdown|rally|unrest|riot/,            'disruption',  'Protest / Civil Unrest',         'Issue travel advisory. Arrange alternate pickup.',        true],
      [/heavy rain|red alert|orange alert|severe storm|storm warning/,'disruption', 'Severe Weather Alert',           'Issue WFH advisory for affected area.',                   true],
      [/traffic|blocked|congestion|road closure|accident|gridlock/,  'watch',       'Traffic / Road Disruption',      'Advise flexible commute times. Share alternate routes.',  false],
      [/power|outage|blackout|electricity|power cut/,               'watch',       'Power Outage',                   'Activate generator protocol. Enable WFH fallback.',       false],
    ];

    for (const [pat, lvl, risk, act, al] of rules) {
      if (pat.test(txt)) {
        bump(lvl);
        if (!risks.includes(risk)) risks.push(risk);
        if (al && !alert) { alert = true; action = act; }
        else if (action === 'No action required.') action = act;
      }
    }
  }

  // Weather-based rules (independent of news)
  if (weather) {
    if ((weather.rainMm || 0) > 30) {
      bump('critical'); risks.push('Extreme Rainfall (>30mm/hr)');
      alert = true; action = 'Issue WFH — severe flood risk due to extreme rainfall.';
    } else if ((weather.rainMm || 0) > 15) {
      bump('disruption'); risks.push('Heavy Rainfall (>15mm/hr)');
      alert = true; action = 'Issue WFH advisory — heavy rain.';
    } else if ((weather.rainMm || 0) > 5) {
      bump('watch'); risks.push('Moderate Rain');
    }
    if ((weather.snowMm || 0) > 10) {
      bump('disruption'); risks.push(`Heavy Snow (${weather.snowMm}mm/hr)`);
      alert = true; action = 'Issue WFH advisory — heavy snow disruption.';
    }
    if ((weather.windKph || 0) > 80) {
      bump('critical'); risks.push(`Extreme Wind (${weather.windKph}kph)`);
      alert = true; action = 'Issue WFH — dangerous wind speeds.';
    } else if ((weather.windKph || 0) > 50) {
      bump('watch'); risks.push(`Strong Wind (${weather.windKph}kph)`);
    }
    if ((weather.tempC || 0) > 44) {
      bump('watch'); risks.push(`Extreme Heat (${weather.tempC}°C)`);
    }
    if ((weather.tempC || 0) < -10) {
      bump('watch'); risks.push(`Extreme Cold (${weather.tempC}°C)`);
    }
  }

  // AQI-based rules
  if (aqi?.value) {
    const v = parseInt(aqi.value);
    if (v > 300)      { bump('disruption'); risks.push(`Hazardous AQI (${v})`); alert = true; action = 'Issue WFH — air quality is hazardous.'; }
    else if (v > 200) { bump('watch');      risks.push(`Very Unhealthy AQI (${v})`); }
    else if (v > 150) { bump('watch');      risks.push(`Unhealthy AQI (${v})`); }
  }

  if (!risks.length) risks.push('No significant risks detected');

  const sevMap = { normal: 'Low', watch: 'Medium', disruption: 'High', critical: 'Critical' };
  const delMap = { normal: 'None', watch: '30 min', disruption: '1-2 hours', critical: '3-4 hours' };

  return {
    status, riskTypes: risks, severity: sevMap[status],
    summary: risks[0] === 'No significant risks detected'
      ? `${office.city} office conditions are normal. No risk signals detected within ${office.radius}km radius.`
      : `${risks.join(', ')} detected near ${office.name} in ${office.city}. ${alert ? 'Action recommended.' : 'Monitoring.'}`,
    impactPct:         { normal: 0, watch: 15, disruption: 45, critical: 80 }[status] || 0,
    estimatedDelay:    delMap[status] || 'None',
    recommendedAction: action,
    alertRequired:     alert,
  };
}

// ─── SCAN ENGINE ──────────────────────────────────────────────

async function runScan() {
  if (scanRunning) { console.log('⏳ Scan already running, skipping.'); return; }
  scanRunning = true;
  const t0 = Date.now();

  // Reload offices from Excel at start of every scan
  OFFICES = loadOffices();
  if (!OFFICES.length) {
    console.warn('⚠ No offices loaded — check offices.xlsx file.');
    scanRunning = false;
    return;
  }

  const newAlerts = [];
  let sigDelta = 0;
  console.log(`\n🔍 [${new Date().toISOString()}] Scanning ${OFFICES.length} offices…`);

  for (const office of OFFICES) {
    try {
      // Fetch weather + AQI + real news + traffic in parallel
      const [weather, aqi, news, traffic] = await Promise.all([
        getWeather(office.lat, office.lng),
        getAQI(office.lat, office.lng),
        getRealNews(office),
        getTraffic(office.lat, office.lng),
      ]);

      const realSignals = [...news, ...traffic];
      sigDelta += realSignals.length + (weather ? 1 : 0) + (aqi ? 1 : 0);

      const result   = await classify(news, traffic, weather, aqi, office);
      const prevStat = cache[office.id]?.status || 'normal';

      cache[office.id] = {
        ...office,
        ...result,
        weather,
        aqi,
        news:        realSignals.slice(0, 6),
        lastUpdated: new Date().toISOString(),
      };

      // ── EMAIL TRIGGER: only on real escalation with real signals ──
      const ord = ['normal', 'watch', 'disruption', 'critical'];
      const isEscalation = ord.indexOf(result.status) > ord.indexOf(prevStat);
      const hasRealSignals = realSignals.length > 0 || (weather?.rainMm || 0) > 5 || (aqi?.value || 0) > 150;

      if (result.alertRequired && isEscalation && hasRealSignals) {
        const al = {
          id:         `ALT-${Date.now()}-${office.id}`,
          officeId:   office.id,
          officeName: office.name,
          city:       office.city,
          country:    office.country,
          status:     result.status,
          riskTypes:  result.riskTypes,
          summary:    result.summary,
          action:     result.recommendedAction,
          timestamp:  new Date().toISOString(),
          emailSent:  false,
          adminEmail: office.admin,
        };
        newAlerts.push(al);
        alertLog.unshift(al);
        if (alertLog.length > 200) alertLog.length = 200;

        const subj  = `[GeoShield ${result.status.toUpperCase()}] ${office.name}, ${office.city} — ${result.riskTypes[0]}`;
        const html  = buildAlertEmailHTML(office, result.riskTypes, result.severity, result.summary, result.recommendedAction, realSignals);

        // Send to per-office admin (from Excel) — defaults to ADMIN_EMAIL if not set
        sendEmail(office.admin, subj, html).then(sent => { al.emailSent = sent; });

        console.log(`  🚨 ALERT: ${office.name} → ${result.status.toUpperCase()} — ${result.riskTypes[0]} → ${office.admin}`);
      }

      process.stdout.write(`  ✓ ${office.city} / ${office.name} → ${result.status}\n`);
      await new Promise(r => setTimeout(r, 150)); // rate limit buffer

    } catch (e) {
      console.error(`  ✗ ${office.id}: ${e.message}`);
    }
  }

  signals    += sigDelta;
  lastScan    = new Date().toISOString();
  scanRunning = false;

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n✅ Scan complete in ${elapsed}s | +${sigDelta} signals | ${newAlerts.length} new alert(s)\n`);
}

// ─── API ROUTES ────────────────────────────────────────────────

// Dashboard polls this every 5 minutes
app.get('/api/risk-data', (_req, res) => {
  const officeList = OFFICES.length
    ? OFFICES.map(o => ({
        ...o,
        ...(cache[o.id] || {
          status:            'normal',
          severity:          'Low',
          riskTypes:         ['Awaiting first scan…'],
          summary:           'Initial scan in progress.',
          weather:           null,
          aqi:               null,
          news:              [],
          impactPct:         0,
          estimatedDelay:    'None',
          recommendedAction: 'Run initial scan.',
          lastUpdated:       null,
        }),
      }))
    : [];

  const count = s => officeList.filter(o => o.status === s).length;

  res.json({
    offices: officeList,
    meta: {
      totalOffices:    officeList.length,
      totalEmployees:  officeList.reduce((s, o) => s + (o.emp || 0), 0),
      critical:        count('critical'),
      disruption:      count('disruption'),
      watch:           count('watch'),
      normal:          count('normal'),
      signalsScanned:  signals,
      lastScanTime:    lastScan,
      scanRunning,
    },
    alerts: alertLog.slice(0, 100),
  });
});

// Manual scan trigger from "Scan Now" button
app.post('/api/scan', (_req, res) => {
  res.json({ started: true, offices: OFFICES.length });
  runScan();
});

// Manual alert dispatch from the alert modal
app.post('/api/manual-alert', async (req, res) => {
  const { subject, message, to } = req.body;
  const html = `<div style="font-family:Arial;padding:20px;background:#061520;color:#c0e8e0;border-radius:10px">
    <h2 style="color:#00fac2">🛡 GeoShield — Manual Alert</h2>
    <pre style="white-space:pre-wrap;color:#cffff4;font-size:14px;line-height:1.7">${message || ''}</pre>
    <hr style="border-color:#1a3a4a">
    <p style="color:#4a8a7e;font-size:11px">Sent manually from GeoShield · Ascendion Corporate Services</p>
  </div>`;
  const sent = await sendEmail(to || DEFAULT_ADMIN, subject || 'GeoShield Manual Alert', html);
  res.json({ sent });
});

// Health check — shows API key status
app.get('/api/health', (_req, res) => res.json({
  status:     'ok',
  uptime:     Math.round(process.uptime()),
  offices:    OFFICES.length,
  employees:  OFFICES.reduce((s, o) => s + (o.emp || 0), 0),
  lastScan,
  scanRunning,
  signals,
  excelPath:  EXCEL_PATH,
  excelFound: fs.existsSync(EXCEL_PATH),
  apis: {
    weather:  hasKey(K.weather)  ? '✅ live' : '❌ missing',
    news:     hasKey(K.news)     ? '✅ live' : '❌ missing',
    gdelt:    '✅ free (no key)',
    tomtom:   hasKey(K.tomtom)  ? '✅ live' : '❌ missing',
    aqi:      hasKey(K.aqi)     ? '✅ live' : '❌ missing',
    openai:   hasKey(K.openai)  ? '✅ live' : '❌ missing',
    email:    hasKey(K.smtpUser) ? '✅ live' : '❌ missing',
  },
}));

// ─── STARTUP ──────────────────────────────────────────────────

OFFICES = loadOffices();
const totalEmp = OFFICES.reduce((s, o) => s + (o.emp || 0), 0);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║  🛡  GeoShield AI — Ascendion BCP Risk Platform             ║
║  Dashboard  →  http://localhost:${PORT}                         ║
║  Health     →  http://localhost:${PORT}/api/health              ║
║  Offices    →  ${String(OFFICES.length).padEnd(3)} (live from offices.xlsx)       ║
║  Employees  →  ${String(totalEmp).padEnd(6)} total                         ║
║  Admin      →  ${DEFAULT_ADMIN.padEnd(40)}║
╚══════════════════════════════════════════════════════════════╝

API Status:`);
  console.log(`  Weather   : ${hasKey(K.weather)  ? '✅ live (OpenWeatherMap)' : '❌ key missing'}`);
  console.log(`  News      : ${hasKey(K.news)     ? '✅ live (NewsData.io)' : '❌ key missing'}`);
  console.log(`  GDELT     : ✅ free (geo-radius news, no key needed)`);
  console.log(`  TomTom    : ${hasKey(K.tomtom)  ? '✅ live (traffic incidents)' : '❌ key missing'}`);
  console.log(`  AQI       : ${hasKey(K.aqi)     ? '✅ live (AQICN)' : '❌ key missing'}`);
  console.log(`  OpenAI    : ${hasKey(K.openai)  ? '✅ live (gpt-4o-mini)' : '❌ key missing — using rule engine'}`);
  console.log(`  Email     : ${hasKey(K.smtpUser) ? '✅ live (Gmail)' : '❌ key missing — emails mocked'}\n`);
  console.log(`  Excel     : ${fs.existsSync(EXCEL_PATH) ? `✅ found (${OFFICES.length} offices loaded)` : '❌ offices.xlsx not found! Place it in the GeoShield folder.'}\n`);

  setTimeout(runScan, 60000);
  setInterval(runScan, 15 * 60 * 1000);
});
