const UNIVERSITY = [33.4957375, 36.320672];
const BUS_COUNT = 5;
const CAPACITY = 12;
const COLORS = ['#b91c1c', '#1d4ed8', '#059669', '#7c3aed', '#ea580c'];

const STORAGE_BOOKINGS_KEY = 'waslni-bookings';
let map;
let buses = [];
let students = [];
let studentMarkers = [];
let bookingHistory = [];
let user = null;
let myMarker = null;
let selectedBusId = null;

function byId(id) { return document.getElementById(id); }
function status(msg) { const el = byId('status'); if (el) el.textContent = msg; }

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const icon = byId('themeIcon');
  if (icon) icon.textContent = theme === 'dark' ? '☀️' : '🌙';
}

function detectSystemTheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

function initTheme() {
  const saved = localStorage.getItem('waslni-theme');
  const theme = saved || detectSystemTheme();
  applyTheme(theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'light' ? 'dark' : 'light';
  applyTheme(next);
  localStorage.setItem('waslni-theme', next);
}

function openLogin() {
  byId('splash').style.display = 'none';
  byId('login-page').style.display = 'flex';
}

function showApp() {
  byId('splash').style.display = 'none';
  byId('login-page').style.display = 'none';
  document.querySelector('.app').style.display = 'block';
}

function getUserKey() {
  if (!user) return null;
  return user.phone || user.id || '';
}

function saveBookingHistory() {
  const key = getUserKey();
  if (!key) return;
  localStorage.setItem(`${STORAGE_BOOKINGS_KEY}-${key}`, JSON.stringify(bookingHistory));
}

function loadBookingHistory() {
  bookingHistory = [];
  const key = getUserKey();
  if (!key) return;
  const raw = localStorage.getItem(`${STORAGE_BOOKINGS_KEY}-${key}`);
  if (raw) {
    try { bookingHistory = JSON.parse(raw); } catch { bookingHistory = []; }
  }
  renderHistory();
}

function initMap() {
  if (map) {
    map.invalidateSize();
    return;
  }

  if (typeof L === 'undefined') {
    status('خطأ: مكتبة Leaflet لم تُحمّل بعد');
    return;
  }

  map = L.map('map').setView(UNIVERSITY, 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
  L.marker(UNIVERSITY).addTo(map).bindPopup('كلية الهندسة - جامعة دمشق');

  const mapDiv = byId('map');
  if (mapDiv) mapDiv.classList.remove('map-loading');
  map.invalidateSize();
}

function initBuses() {
  buses.forEach(b => { if (b.routeLayer) map.removeLayer(b.routeLayer); if (b.marker) map.removeLayer(b.marker); });
  buses = [];
  for (let i = 0; i < BUS_COUNT; i++) {
    const pos = [UNIVERSITY[0] + (Math.random()-0.5)*0.24, UNIVERSITY[1] + (Math.random()-0.5)*0.24];
    const marker = L.marker(pos, {
      icon: L.divIcon({
        html: '<div class="bus-icon">🚌<span class="bus-number">' + (i + 1) + '</span></div>',
        className: 'real-bus-icon',
        iconSize:[28,28],
        iconAnchor:[14,14]
      })
    }).addTo(map);
    buses.push({ id:i+1, position:pos, marker, passengers:0, seats:CAPACITY, accessible:i===0, eta:'—', routeLayer:null, students:[] });
  }
  updateBusList();
}

function generateStudents() {
  students=[];
  studentMarkers.forEach(m=>map.removeLayer(m));
  studentMarkers=[];
  const count = 7 + Math.floor(Math.random()*7);
  for (let i=0;i<count;i++) {
    const pos=[UNIVERSITY[0]+(Math.random()-0.5)*0.45, UNIVERSITY[1]+(Math.random()-0.5)*0.45];
    students.push({id:i+1, position:pos});
    const marker = L.marker(pos,{ icon:L.divIcon({ html:'<div class="real-student-marker">•</div>', className:'real-student-icon', iconSize:[14,14], iconAnchor:[7,7]}) }).addTo(map);
    studentMarkers.push(marker);
  }
  const countEl=byId('studentCount'); if(countEl) countEl.textContent='تم توليد '+students.length+' طالب';
  status('تم توليد '+students.length+' طالب');
}

function locateStudent() {
  if (!navigator.geolocation) { status('GPS غير مدعوم'); return; }
  navigator.geolocation.getCurrentPosition(p=>{
    const pos=[p.coords.latitude,p.coords.longitude];
    if (myMarker) map.removeLayer(myMarker);
    myMarker=L.marker(pos).addTo(map).bindPopup('موقعي').openPopup();
    map.setView(pos,14);
    status('تم تحديد موقعك');
  }, e=>status('فشل تحديد الموقع: '+e.message), {enableHighAccuracy:true, timeout:15000});
}

function closestBus(student, needAccessible=false) {
  let best=null; let bestDist=Infinity;
  buses.forEach(bus=>{
    if (bus.passengers>=bus.seats) return;
    if (needAccessible && !bus.accessible) return;
    const d=map.distance(student.position, bus.position);
    if (d < bestDist) { bestDist=d; best=bus; }
  });
  return best;
}

function assignStudents() {
  buses.forEach(b=>b.students=[]);
  students.forEach(s=>{
    const bus=closestBus(s);
    if (bus) bus.students.push(s);
  });
}

function nearestNeighbor(start, points) {
  const ordered=[];
  const remaining=[...points];
  let current=start;
  while (remaining.length>0) {
    let bestI=0; let bestD=Infinity;
    remaining.forEach((p,i)=>{ const d=map.distance(current,p.position); if (d < bestD) { bestD=d; bestI=i; }});
    ordered.push(remaining.splice(bestI,1)[0]);
    current=ordered[ordered.length-1].position;
  }
  return ordered;
}

function twoOptRoute(points) {
  if (points.length < 4) return points;
  let route = [...points];
  let improved = true;
  let iterations = 0;
  const maxIterations = 100; // حد أقصى للتكرار لتجنب الحلقة اللانهائية
  while (improved && iterations < maxIterations) {
    improved = false;
    for (let i = 1; i < route.length - 2; i++) {
      for (let j = i + 1; j < route.length - 1; j++) {
        const a = route[i - 1], b = route[i], c = route[j], d = route[j + 1];
        const oldDist = map.distance(a, b) + map.distance(c, d);
        const newDist = map.distance(a, c) + map.distance(b, d);
        if (newDist < oldDist) {
          route = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
    iterations++;
  }
  return route;
}

async function osrmRoute(points) {
  if (!points || points.length < 2) return { coords:[], dist:0, time:0 };
  const coords = points.map(p=>p[1]+','+p[0]).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.routes || !data.routes[0]) return { coords:points, dist:0, time:0 };
    const route = data.routes[0];
    return { coords: route.geometry.coordinates.map(c=>[c[1],c[0]]), dist: route.distance||0, time: route.duration||0 };
  } catch { return { coords:points, dist:0, time:0 }; }
}

async function calculateRoutes() {
  if (!students.length) { status('لا يوجد طلاب، توليد الطلاب أولاً'); return; }
  assignStudents();
  const summaries=[];
  let totalDist = 0;
  let totalTime = 0;
  for (const bus of buses) {
    if (bus.routeLayer) map.removeLayer(bus.routeLayer);
    const ordered = nearestNeighbor(bus.position, bus.students);
    const routePoints = [bus.position, ...ordered.map(s=>s.position), UNIVERSITY];
    const improved = twoOptRoute(routePoints);
    const result = await osrmRoute(improved);
    const coords = result.coords.length ? result.coords : improved;
    bus.routeLayer = L.polyline(coords, { color: COLORS[(bus.id-1)%COLORS.length], weight:7, opacity:0.9, smoothFactor:1 }).addTo(map);
    const distKm = result.dist ? (result.dist/1000).toFixed(1) : (map.distance(bus.position, UNIVERSITY)/1000).toFixed(1);
    const eta = result.time ? Math.max(1, Math.round(result.time/60)) : Math.round(map.distance(bus.position, UNIVERSITY)/750);
    bus.eta = eta + ' دقيقة';
    animateBus(bus, coords);
    summaries.push(`باص ${bus.id}: ${distKm} كم • ${bus.eta}`);
    totalDist += Number(distKm);
    totalTime += eta;
  }
  const routeInfo = byId('routeInfo');
  if (routeInfo) {
    routeInfo.innerHTML = `
      <div>إجمالي المسافة: ${totalDist.toFixed(1)} كم</div>
      <div>الإجمالي الوقت: ${totalTime} دقيقة</div>
      ${summaries.map(s => `<div>${s}</div>`).join('')}
    `;
  }
  updateBusList();
  status(`تم حساب المسارات: ${totalDist.toFixed(1)} كم - ${totalTime} دقيقة`);
}

function animateBus(bus, coords) {
  if (!coords || coords.length < 2) return;

  const segments = [];
  let totalDistance = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = map.distance(coords[i], coords[i + 1]);
    segments.push({ start: coords[i], end: coords[i + 1], distance: d });
    totalDistance += d;
  }
  if (totalDistance === 0) return;

  const speed = 120; // متر/ثانية
  const duration = Math.max(1200, (totalDistance / speed) * 1000);
  let startTime = null;

  function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function animate(time) {
    if (!startTime) startTime = time;
    const elapsed = time - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = easeInOut(progress);
    const traveled = eased * totalDistance;

    let currentDist = 0;
    let segment = segments[0];
    for (let i = 0; i < segments.length; i++) {
      if (currentDist + segments[i].distance >= traveled) {
        segment = segments[i];
        break;
      }
      currentDist += segments[i].distance;
    }

    const segProgress = segment.distance === 0 ? 1 : (traveled - currentDist) / segment.distance;
    const lat = segment.start[0] + (segment.end[0] - segment.start[0]) * segProgress;
    const lng = segment.start[1] + (segment.end[1] - segment.start[1]) * segProgress;

    bus.marker.setLatLng([lat, lng]);
    bus.position = [lat, lng];

    const angle = Math.atan2(segment.end[1] - segment.start[1], segment.end[0] - segment.start[0]) * 180 / Math.PI;
    const busIcon = bus.marker._icon ? bus.marker._icon.querySelector('.bus-icon') : null;
    if (busIcon) {
      busIcon.style.transform = `rotate(${angle}deg)`;
    }

    if (progress < 1) {
      requestAnimationFrame(animate);
    }
  }

  requestAnimationFrame(animate);
}

function populateBusSelect() {
  const select = byId('busSelect');
  if (!select) return;
  const selected = select.value;
  select.innerHTML = '<option value="">أختَر باصاً</option>';
  buses.forEach(bus => {
    const option = document.createElement('option');
    option.value = String(bus.id);
    option.textContent = `باص ${bus.id} (${bus.passengers}/${bus.seats}) ${bus.accessible ? 'مهيأ' : ''}`;
    select.appendChild(option);
  });
  if (selected) select.value = selected;
}

function chooseBus(busId) {
  selectedBusId = busId;
  const selectedText = byId('selectedBus');
  if (selectedText) selectedText.textContent = `تم اختيار باص ${busId}`;
  updateBusList();
}

function updateDashboardSummary() {
  const totalBusesEl = byId('totalBuses');
  const totalStudentsEl = byId('totalStudents');
  const totalBookingsEl = byId('totalBookings');
  if (totalBusesEl) totalBusesEl.textContent = buses.length;
  if (totalStudentsEl) totalStudentsEl.textContent = students.length;
  if (totalBookingsEl) totalBookingsEl.textContent = bookingHistory.length;
}

function updateBusList() {
  const ul = byId('busList'); if (!ul) return; ul.innerHTML='';
  buses.forEach(bus => {
    const li = document.createElement('li');
    const color = COLORS[(bus.id - 1) % COLORS.length];
    li.className = 'bus-item' + (selectedBusId === bus.id ? ' selected-bus' : '');
    li.style.cursor = 'pointer';
    li.style.borderLeft = `6px solid ${color}`;
    const type = bus.accessible ? 'مهيأ' : 'عادي';
    const remaining = bus.seats - bus.passengers;
    li.innerHTML = `
      <div class="bus-item-row">
        <div>
          <strong>باص ${bus.id}</strong>
          <span class="bus-tag ${bus.accessible ? 'accessible' : ''}">${type}</span>
        </div>
        <div>${remaining} مقعد</div>
      </div>
    `;
    li.addEventListener('click', () => chooseBus(bus.id));
    ul.appendChild(li);
  });
  updateDashboardSummary();
}


function renderHistory() {
  const history = byId('history'); if (!history) return; history.innerHTML='';
  if (!bookingHistory.length) { history.innerHTML='<li>لا توجد حجوزات</li>'; return; }
  bookingHistory.forEach(item=>{ const li=document.createElement('li'); li.className='history-item'; li.textContent=item; history.appendChild(li); });
}

function reloadRoutes() {
  if (!map) { status('الرجاء تحميل الخريطة أولاً'); return; }
  if (!students.length) { status('لا يوجد طلاب لإعادة حساب المسارات'); return; }
  calculateRoutes();
}

function resetSystem() {
  students = [];
  studentMarkers.forEach(m => { if (map && map.hasLayer && map.hasLayer(m)) map.removeLayer(m); });
  studentMarkers = [];

  buses.forEach(b => {
    if (b.routeLayer && map && map.hasLayer && map.hasLayer(b.routeLayer)) map.removeLayer(b.routeLayer);
    if (b.marker && map && map.hasLayer && map.hasLayer(b.marker)) map.removeLayer(b.marker);
  });

  initBuses();
  if (byId('studentCount')) byId('studentCount').textContent = '';
  bookingHistory = [];
  saveBookingHistory();
  renderHistory();
  status('تم إعادة تهيئة النظام');
}

function exportBookings() {
  if (!bookingHistory.length) { status('لا يوجد حجوزات للتصدير'); return; }
  const csv=['الطالب,رقم الطالب,باص'];
  bookingHistory.forEach(r=>{
    const parts = r.includes(' | ') ? r.split(' | ') : r.split(' → ');
    if (parts.length === 3) {
      csv.push(parts.join(','));
    } else {
      csv.push(r);
    }
  });
  const blob = new Blob([csv.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='bookings.csv'; a.click(); URL.revokeObjectURL(url); status('تم تصدير الحجوزات');
}

function openModal(text) {
  const modal = byId('confirmModal');
  if (!modal) return;
  const confirmText = byId('confirmText');
  if (confirmText) confirmText.textContent = text;
  modal.style.display = 'flex';
}

function closeModal() {
  const modal = byId('confirmModal');
  if (modal) modal.style.display = 'none';
}

function confirmBooking() {
  closeModal();
  book(true);
}

function book() {
  if (!user) { status('سجل دخول أولاً'); return; }
  const busType = byId('busType') ? byId('busType').value : 'any';
  const key = getUserKey();
  if (!key) { status('خطأ: بيانات المستخدم غير صحيحة'); return; }
  if (bookingHistory.some(item => item.includes(key))) {
    status('أنت محجوز بالفعل');
    return;
  }

  let bus = null;
  if (selectedBusId) {
    bus = buses.find(b => b.id === selectedBusId);
    if (!bus) { status('الباص المحدد غير موجود'); return; }
    if (bus.passengers >= bus.seats) { status('الباص المختار ممتلئ'); return; }
    if (busType === 'accessible' && !bus.accessible) { status('الباص المختار ليس مهيأً'); return; }
    if (busType === 'normal' && bus.accessible) { status('الباص المختار مهيأ، اختر عادي أو أي'); return; }
  }

  if (!bus) {
    const available = buses
      .filter(b => b.passengers < b.seats)
      .filter(b => busType === 'any' || (busType === 'accessible' && b.accessible) || (busType === 'normal' && !b.accessible));
    if (!available.length) { status('لا يوجد باص متاح لهذا النوع'); return; }
    available.sort((a, b) => a.passengers - b.passengers || a.id - b.id);
    bus = available[0];
    selectedBusId = bus.id;
    if (byId('selectedBus')) byId('selectedBus').textContent = `تم اختيار باص ${bus.id} (${bus.passengers}/${bus.seats})`;
  }

  bus.passengers += 1;
  const record = `${user.name} | ${key} | باص ${bus.id}`;
  bookingHistory.push(record);
  saveBookingHistory();
  renderHistory();
  updateBusList();
  status(`تم الحجز في باص ${bus.id}. المقاعد الآن ${bus.passengers}/${bus.seats}`);
  console.log('حجز باص', bus.id, 'الركاب', bus.passengers, '/', bus.seats);
}

function initBusTypeSelect() {
  const select = byId('busType');
  if (!select) return;
  
  select.addEventListener('change', () => {
    selectedBusId = null;
    const selectedBusEl = byId('selectedBus');
    if (!selectedBusEl) return;
    
    const busType = select.value;
    let typeText = '';
    switch(busType) {
      case 'any': typeText = 'أي باص'; break;
      case 'normal': typeText = 'عادي'; break;
      case 'accessible': typeText = 'مهيأ'; break;
      default: typeText = 'غير محدد'; break;
    }
    
    selectedBusEl.textContent = `اختر نوعاً للحجز: ${typeText} ثم اضغط حجز`;
    selectedBusEl.style.color = '#1d4ed8';
    updateBusList();
  });
}


function bookNext() {
  if (!user) { status('سجل دخول أولاً'); return; }
  const busType = byId('busType') ? byId('busType').value : 'any';

  if (selectedBusId) {
    const current = buses.find(b => b.id === selectedBusId);
    if (current && current.passengers < current.seats &&
        (busType === 'any' || (busType === 'accessible' && current.accessible) || (busType === 'normal' && !current.accessible))) {
      status(`الباص ${current.id} جاهز، اضغط حجز مقعد`);
      return;
    }
  }

  const available = buses.filter(b => b.passengers < b.seats &&
    (busType === 'any' || (busType === 'accessible' && b.accessible) || (busType === 'normal' && !b.accessible)));
  if (!available.length) {
    status('لا يوجد باص متاح يطابق متطلباتك الآن');
    selectedBusId = null;
    return;
  }

  available.sort((a, b) => a.passengers - b.passengers || a.id - b.id);
  const nextBus = available[0];
  selectedBusId = nextBus.id;
  if (byId('selectedBus')) byId('selectedBus').textContent = `الباص التالي: ${nextBus.id} (${nextBus.passengers}/${nextBus.seats})`;
  status(`اخترنا لك باص ${nextBus.id}. اضغط حجز مقعد الآن`);
  updateBusList();
}

function login() {
  const name = byId('name').value.trim();
  const phone = byId('phone').value.trim();
  const loginMsg = byId('login-msg');
  const phonePattern = /^09\d{8}$/;
  if (!name || !phone) {
    if (loginMsg) loginMsg.textContent = 'أدخل الاسم ورقم الهاتف';
    return;
  }
  if (!phonePattern.test(phone)) {
    if (loginMsg) loginMsg.textContent = 'أدخل رقم هاتف سوري صالح يبدأ بـ09 ويحتوي على 10 أرقام';
    return;
  }
  if (loginMsg) loginMsg.textContent = '';
  user = { name, phone };
  bookingHistory = [];
  saveBookingHistory();
  renderHistory();
  showApp();
  initMap();
  initBuses();
  updateBusList();
  status('مرحباً ' + name);
}

window.addEventListener('load', () => {
  initTheme();
  initBusTypeSelect();
  byId('splash').style.display = 'flex';
  byId('login-page').style.display = 'none';
  document.querySelector('.app').style.display = 'none';
  initMap();
  status('النظام جاهز');
  setTimeout(() => {
    byId('splash').style.display = 'none';
    byId('login-page').style.display = 'flex';
    if (map && map.invalidateSize) map.invalidateSize();
  }, 5000); // مدة عرض اللوغو 5 ثواني
});
