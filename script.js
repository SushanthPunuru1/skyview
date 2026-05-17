// ── CONFIG ───────────────────────────────────────────────────────────────────
const API_KEY  = '566a071cb63f810898123e03af2aac7d';
const BASE_URL = 'https://api.openweathermap.org/data/2.5';
const GEO_URL  = 'https://api.openweathermap.org/geo/1.0/direct';

// ── STATE ────────────────────────────────────────────────────────────────────
let isCelsius    = true;
let currentData  = null;
let forecastData = null;
let map          = null;
let mapMarker    = null;
let acTimer      = null;       // debounce timer for autocomplete
let acController = null;       // AbortController for in-flight geo requests
let acIndex      = -1;         // keyboard-highlighted suggestion index
let isAppMode    = false;      // have we transitioned out of landing?

// ── DOM REFS ─────────────────────────────────────────────────────────────────
const cityInput       = document.getElementById('cityInput');
const searchBtn       = document.getElementById('searchBtn');
const searchContainer = document.getElementById('searchContainer');
const autocompleteEl  = document.getElementById('autocompleteDropdown');
const unitToggle      = document.getElementById('unitToggle');
const errorMsg        = document.getElementById('errorMsg');
const mainContent     = document.getElementById('mainContent');
const skeleton        = document.getElementById('skeleton');
const emptyState      = document.getElementById('emptyState');
const cityName        = document.getElementById('cityName');
const dateTime        = document.getElementById('dateTime');
const temperature     = document.getElementById('temperature');
const feelsLike       = document.getElementById('feelsLike');
const condition       = document.getElementById('condition');
const weatherIcon     = document.getElementById('weatherIcon');
const humidity        = document.getElementById('humidity');
const windSpeed       = document.getElementById('windSpeed');
const pressure        = document.getElementById('pressure');
const visibility      = document.getElementById('visibility');
const forecastGrid    = document.getElementById('forecastGrid');

// ── LEAFLET ICON FIX (CDN path) ───────────────────────────────────────────────
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// ── HELPERS ───────────────────────────────────────────────────────────────────
const kelvinToC = k => k - 273.15;
const kelvinToF = k => (k - 273.15) * 9 / 5 + 32;

function formatTemp(k) {
  const v = isCelsius ? kelvinToC(k) : kelvinToF(k);
  return `${Math.round(v)}°${isCelsius ? 'C' : 'F'}`;
}

function formatWind(mps) {
  return isCelsius
    ? `${Math.round(mps * 3.6)} km/h`
    : `${Math.round(mps * 2.237)} mph`;
}

function formatDate() {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

function getDayName(ts) {
  return new Date(ts * 1000).toLocaleDateString('en-US', { weekday: 'short' });
}

function iconUrl(code, size = '2x') {
  return `https://openweathermap.org/img/wn/${code}@${size}.png`;
}

// ── LANDING → APP TRANSITION ──────────────────────────────────────────────────
async function enterAppMode() {
  if (isAppMode) return;
  isAppMode = true;

  // Animate the hero out
  const hero = document.getElementById('landingHero');
  hero.classList.add('exiting');

  // Let the exit animation play, then switch layout
  await new Promise(r => setTimeout(r, 350));
  document.body.setAttribute('data-mode', 'app');
}

// ── THEME ─────────────────────────────────────────────────────────────────────
function applyTheme(weatherId, dt, sunrise, sunset) {
  let theme;
  const isNight = dt < sunrise || dt > sunset;

  if (isNight) {
    theme = 'night';
  } else if (weatherId >= 200 && weatherId < 300) {
    theme = 'thunderstorm';
  } else if (weatherId >= 300 && weatherId < 600) {
    theme = 'rain';
  } else if (weatherId >= 600 && weatherId < 700) {
    theme = 'snow';
  } else if (weatherId >= 700 && weatherId < 800) {
    theme = 'mist';
  } else if (weatherId === 800) {
    theme = 'clear';
  } else if (weatherId <= 802) {
    theme = 'partly-cloudy';
  } else {
    theme = 'cloudy';
  }

  document.body.setAttribute('data-theme', theme);
}

// ── MAP ───────────────────────────────────────────────────────────────────────
function updateMap(lat, lon, label) {
  if (!map) {
    map = L.map('weatherMap', { zoomControl: true }).setView([lat, lon], 11);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map);
  } else {
    map.setView([lat, lon], 11);
  }

  if (mapMarker) mapMarker.remove();
  mapMarker = L.marker([lat, lon])
    .addTo(map)
    .bindPopup(`<strong>${label}</strong>`)
    .openPopup();

  setTimeout(() => map && map.invalidateSize(), 150);
}

// ── UI STATE ──────────────────────────────────────────────────────────────────
function showSkeleton() {
  emptyState.hidden  = true;
  mainContent.hidden = true;
  skeleton.hidden    = false;
}

function showMain() {
  skeleton.hidden    = true;
  emptyState.hidden  = true;
  mainContent.hidden = false;
}

function showEmpty() {
  skeleton.hidden    = true;
  mainContent.hidden = true;
  emptyState.hidden  = false;
}

function setError(msg) { errorMsg.textContent = msg; }
function clearError()  { errorMsg.textContent = ''; }

// ── RENDER CURRENT ────────────────────────────────────────────────────────────
function renderCurrent() {
  const d = currentData;
  cityName.textContent    = `${d.name}, ${d.sys.country}`;
  dateTime.textContent    = formatDate();
  temperature.textContent = formatTemp(d.main.temp);
  feelsLike.textContent   = formatTemp(d.main.feels_like);
  condition.textContent   = d.weather[0].description;
  weatherIcon.src         = iconUrl(d.weather[0].icon);
  weatherIcon.alt         = d.weather[0].description;
  humidity.textContent    = `${d.main.humidity}%`;
  windSpeed.textContent   = formatWind(d.wind.speed);
  pressure.textContent    = `${d.main.pressure} hPa`;
  visibility.textContent  = `${(d.visibility / 1000).toFixed(1)} km`;
}

// ── RENDER FORECAST ───────────────────────────────────────────────────────────
function renderForecast() {
  const dailyMap = new Map();

  forecastData.list.forEach(item => {
    const key = new Date(item.dt * 1000).toDateString();
    if (!dailyMap.has(key)) {
      dailyMap.set(key, item);
    } else {
      const prev = dailyMap.get(key);
      const ph = new Date(prev.dt * 1000).getHours();
      const ch = new Date(item.dt * 1000).getHours();
      if (Math.abs(ch - 12) < Math.abs(ph - 12)) dailyMap.set(key, item);
    }
  });

  const days = [...dailyMap.values()].slice(1, 6);

  forecastGrid.innerHTML = days.map(day => `
    <div class="forecast-card">
      <p class="forecast-day">${getDayName(day.dt)}</p>
      <img class="forecast-icon" src="${iconUrl(day.weather[0].icon)}" alt="${day.weather[0].description}" />
      <p class="forecast-condition">${day.weather[0].description}</p>
      <div class="forecast-temps">
        <span class="forecast-high">${formatTemp(day.main.temp_max)}</span>
        <span class="forecast-low">${formatTemp(day.main.temp_min)}</span>
      </div>
    </div>
  `).join('');
}

// ── PROCESS & DISPLAY ────────────────────────────────────────────────────────
function processData() {
  renderCurrent();
  renderForecast();
  applyTheme(
    currentData.weather[0].id,
    currentData.dt,
    currentData.sys.sunrise,
    currentData.sys.sunset
  );
  showMain();
  const { lat, lon } = currentData.coord;
  requestAnimationFrame(() => updateMap(lat, lon, `${currentData.name}, ${currentData.sys.country}`));
}

// ── FETCH BY CITY NAME ────────────────────────────────────────────────────────
async function fetchWeather(city) {
  if (!city.trim()) return;
  clearError();
  await enterAppMode();
  showSkeleton();
  hideAC();

  try {
    const [cRes, fRes] = await Promise.all([
      fetch(`${BASE_URL}/weather?q=${encodeURIComponent(city)}&appid=${API_KEY}`),
      fetch(`${BASE_URL}/forecast?q=${encodeURIComponent(city)}&appid=${API_KEY}`),
    ]);

    if (!cRes.ok) {
      if (cRes.status === 404) throw new Error(`City "${city}" not found. Check the spelling and try again.`);
      if (cRes.status === 401) throw new Error('Invalid API key. Check your OpenWeatherMap API key.');
      throw new Error('Failed to fetch weather data. Please try again.');
    }

    currentData  = await cRes.json();
    forecastData = await fRes.json();
    processData();
  } catch (err) {
    setError(err.message);
    showEmpty();
  }
}

// ── FETCH BY COORDS (autocomplete selection) ──────────────────────────────────
async function fetchByCoords(lat, lon) {
  clearError();
  await enterAppMode();
  showSkeleton();
  hideAC();

  try {
    const [cRes, fRes] = await Promise.all([
      fetch(`${BASE_URL}/weather?lat=${lat}&lon=${lon}&appid=${API_KEY}`),
      fetch(`${BASE_URL}/forecast?lat=${lat}&lon=${lon}&appid=${API_KEY}`),
    ]);

    if (!cRes.ok) throw new Error('Failed to fetch weather data. Please try again.');

    currentData  = await cRes.json();
    forecastData = await fRes.json();
    processData();
  } catch (err) {
    setError(err.message);
    showEmpty();
  }
}

// ── AUTOCOMPLETE ──────────────────────────────────────────────────────────────
function hideAC() {
  autocompleteEl.hidden    = true;
  autocompleteEl.innerHTML = '';
  acIndex = -1;
}

function setACHighlight(items) {
  items.forEach((el, i) => el.classList.toggle('highlighted', i === acIndex));
}

async function fetchSuggestions(q) {
  if (q.length < 2) { hideAC(); return; }

  // Cancel any previous in-flight request to prevent stale results
  if (acController) {
    acController.abort();
  }
  acController = new AbortController();

  try {
    const res = await fetch(
      `${GEO_URL}?q=${encodeURIComponent(q)}&limit=5&appid=${API_KEY}`,
      { signal: acController.signal }
    );
    acController = null;

    if (!res.ok) return;
    const list = await res.json();
    if (!list.length) { hideAC(); return; }

    autocompleteEl.innerHTML = list.map(s => {
      const meta = [s.state, s.country].filter(Boolean).join(', ');
      return `
        <div class="autocomplete-item" role="option"
             data-lat="${s.lat}" data-lon="${s.lon}" data-label="${s.name}, ${meta}">
          <svg class="autocomplete-pin" width="14" height="14" viewBox="0 0 24 24"
               fill="none" stroke="currentColor" stroke-width="2.5">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
            <circle cx="12" cy="10" r="3"/>
          </svg>
          <span class="autocomplete-name">${s.name}</span>
          <span class="autocomplete-meta">${meta}</span>
        </div>`;
    }).join('');

    autocompleteEl.querySelectorAll('.autocomplete-item').forEach(item => {
      item.addEventListener('mouseenter', () => {
        const items = [...autocompleteEl.querySelectorAll('.autocomplete-item')];
        acIndex = items.indexOf(item);
        setACHighlight(items);
      });
      item.addEventListener('click', () => {
        cityInput.value = item.dataset.label;
        fetchByCoords(parseFloat(item.dataset.lat), parseFloat(item.dataset.lon));
      });
    });

    autocompleteEl.hidden = false;
    acIndex = -1;
  } catch (err) {
    if (err.name === 'AbortError') return; // Silently ignore cancelled requests
    hideAC();
  }
}

// ── EVENTS ────────────────────────────────────────────────────────────────────
cityInput.addEventListener('input', () => {
  clearTimeout(acTimer);
  // 200ms debounce — short enough to feel instant, long enough to batch keystrokes
  acTimer = setTimeout(() => fetchSuggestions(cityInput.value.trim()), 200);
});

cityInput.addEventListener('keydown', e => {
  const items = [...autocompleteEl.querySelectorAll('.autocomplete-item')];

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    acIndex = Math.min(acIndex + 1, items.length - 1);
    setACHighlight(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    acIndex = Math.max(acIndex - 1, -1);
    setACHighlight(items);
  } else if (e.key === 'Enter') {
    if (acIndex >= 0 && items[acIndex]) {
      items[acIndex].click();
    } else {
      fetchWeather(cityInput.value);
    }
    hideAC();
  } else if (e.key === 'Escape') {
    hideAC();
  }
});

searchBtn.addEventListener('click', () => fetchWeather(cityInput.value));

document.addEventListener('click', e => {
  if (!searchContainer.contains(e.target)) hideAC();
});

unitToggle.addEventListener('click', () => {
  isCelsius = !isCelsius;
  unitToggle.classList.toggle('fahrenheit', !isCelsius);
  document.getElementById('celsiusLabel').classList.toggle('active', isCelsius);
  document.getElementById('fahrenheitLabel').classList.toggle('active', !isCelsius);
  if (currentData)  renderCurrent();
  if (forecastData) renderForecast();
});

// ── INIT ──────────────────────────────────────────────────────────────────────
// Landing mode: hero is the visual state — no need to show emptyState
// emptyState starts hidden (HTML attr) and only appears after a failed search in app mode
