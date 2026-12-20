// Âm lịch Việt Nam (múi giờ +7), thuật toán của Hồ Ngọc Đức.
// Chạy `node lunar.js` để tự kiểm tra.
const INT = Math.floor, TZ = 7;

function jdFromDate(dd, mm, yy) {
  const a = INT((14 - mm) / 12), y = yy + 4800 - a, m = mm + 12 * a - 3;
  let jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - INT(y / 100) + INT(y / 400) - 32045;
  if (jd < 2299161) jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
  return jd;
}

function newMoonDay(k) {
  const T = k / 1236.85, T2 = T * T, T3 = T2 * T, dr = Math.PI / 180, sin = Math.sin;
  let jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  jd1 += 0.00033 * sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * sin(M * dr) + 0.0021 * sin(2 * dr * M);
  C1 += -0.4068 * sin(Mpr * dr) + 0.0161 * sin(dr * 2 * Mpr) - 0.0004 * sin(dr * 3 * Mpr);
  C1 += 0.0104 * sin(dr * 2 * F) - 0.0051 * sin(dr * (M + Mpr)) - 0.0074 * sin(dr * (M - Mpr));
  C1 += 0.0004 * sin(dr * (2 * F + M)) - 0.0004 * sin(dr * (2 * F - M)) - 0.0006 * sin(dr * (2 * F + Mpr));
  C1 += 0.0010 * sin(dr * (2 * F - Mpr)) + 0.0005 * sin(dr * (2 * Mpr + M));
  const deltat = T < -11
    ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3
    : -0.000278 + 0.000265 * T + 0.000262 * T2;
  return INT(jd1 + C1 - deltat + 0.5 + TZ / 24);
}

function sunLongitude(dayNumber) {
  const T = (dayNumber - 0.5 - TZ / 24 - 2451545.0) / 36525, T2 = T * T, dr = Math.PI / 180;
  const M = 357.52910 + 35999.05030 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const DL = (1.914600 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M)
    + (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.000290 * Math.sin(dr * 3 * M);
  let L = (280.46645 + 36000.76983 * T + 0.0003032 * T2 + DL) * dr;
  L -= Math.PI * 2 * INT(L / (Math.PI * 2));
  return INT(L / Math.PI * 6);
}

function lunarMonth11(yy) {
  const k = INT((jdFromDate(31, 12, yy) - 2415021) / 29.530588853);
  const nm = newMoonDay(k);
  return sunLongitude(nm) >= 9 ? newMoonDay(k - 1) : nm;
}

function leapMonthOffset(a11) {
  const k = INT((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last, i = 1, arc = sunLongitude(newMoonDay(k + i));
  do { last = arc; i++; arc = sunLongitude(newMoonDay(k + i)); } while (arc !== last && i < 14);
  return i - 1;
}

// Dương lịch → [ngày, tháng, năm, nhuận?] âm lịch
function solarToLunar(dd, mm, yy) {
  const dayNumber = jdFromDate(dd, mm, yy);
  const k = INT((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = newMoonDay(k + 1);
  if (monthStart > dayNumber) monthStart = newMoonDay(k);
  let a11 = lunarMonth11(yy), b11 = a11, lunarYear;
  if (a11 >= monthStart) { lunarYear = yy; a11 = lunarMonth11(yy - 1); }
  else { lunarYear = yy + 1; b11 = lunarMonth11(yy + 1); }
  const diff = INT((monthStart - a11) / 29);
  let leap = false, month = diff + 11;
  if (b11 - a11 > 365) {
    const leapDiff = leapMonthOffset(a11);
    if (diff >= leapDiff) { month = diff + 10; leap = diff === leapDiff; }
  }
  if (month > 12) month -= 12;
  if (month >= 11 && diff < 4) lunarYear -= 1;
  return [dayNumber - monthStart + 1, month, lunarYear, leap];
}

// [tên, nghỉ lễ?, icon]
const SOLAR_HOLIDAYS = {
  '01-01': ['Tết Dương lịch', true, '🎆'], '02-03': ['Thành lập Đảng', false, '🚩'], '02-14': ['Valentine', false, '💝'],
  '03-08': ['Quốc tế Phụ nữ', false, '💐'], '03-26': ['Thành lập Đoàn', false, '🌱'], '04-30': ['Giải phóng miền Nam', true, '⭐'],
  '05-01': ['Quốc tế Lao động', true, '🔨'], '05-19': ['Sinh nhật Bác Hồ', false, '🌸'], '06-01': ['Quốc tế Thiếu nhi', false, '🎈'],
  '06-28': ['Gia đình Việt Nam', false, '🏠'], '07-27': ['Thương binh Liệt sĩ', false, '🕯️'], '09-02': ['Quốc khánh', true, '⭐'],
  '10-20': ['Phụ nữ Việt Nam', false, '🌹'], '11-20': ['Nhà giáo Việt Nam', false, '📚'], '12-24': ['Giáng sinh', false, '🎄'],
};
const LUNAR_HOLIDAYS = {
  '1-1': ['Tết Nguyên Đán', true, '🧧'], '1-2': ['Mùng 2 Tết', true, '🧧'], '1-3': ['Mùng 3 Tết', true, '🧧'],
  '1-15': ['Rằm tháng Giêng', false, '🌕'], '3-10': ['Giỗ Tổ Hùng Vương', true, '🥁'], '4-15': ['Phật Đản', false, '🙏'],
  '5-5': ['Tết Đoan Ngọ', false, '🍑'], '7-15': ['Vu Lan', false, '🌹'], '8-15': ['Tết Trung Thu', false, '🏮'], '12-23': ['Ông Công Ông Táo', false, '🐟'],
};

function addHoliday(day, h) { // trùng ngày thì ghép tên, giữ icon đầu tiên
  if (!h) return;
  day.hol = day.hol ? `${day.hol} · ${h[0]}` : h[0];
  day.off = day.off || !!h[1];
  day.icon = day.icon || h[2];
}

// { 'YYYY-MM-DD': { lunar: 'd/m', hol?: tên, off?: nghỉ, icon? } } cho cả năm, có cache.
const _yearCache = {};
function yearInfo(y) {
  if (_yearCache[y]) return _yearCache[y];
  const out = {}, p = n => String(n).padStart(2, '0');
  for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) {
    const d = new Date(t), m = d.getUTCMonth() + 1, dd = d.getUTCDate(), k = `${y}-${p(m)}-${p(dd)}`;
    const [ld, lm, , leap] = solarToLunar(dd, m, y);
    out[k] = { lunar: `${ld}/${lm}${leap ? ' nhuận' : ''}` };
    addHoliday(out[k], !leap && LUNAR_HOLIDAYS[`${lm}-${ld}`]);
    addHoliday(out[k], SOLAR_HOLIDAYS[`${p(m)}-${p(dd)}`]);
    if (lm === 1 && ld === 1 && !leap) { // ngày trước mùng 1 Tết
      const prev = new Date(t - 864e5);
      addHoliday(out[`${y}-${p(prev.getUTCMonth() + 1)}-${p(prev.getUTCDate())}`], ['Giao thừa', true, '🎇']);
    }
  }
  return (_yearCache[y] = out);
}

if (typeof module !== 'undefined') {
  const assert = require('assert');
  const tet = y => Object.keys(yearInfo(y)).find(k => yearInfo(y)[k].hol === 'Tết Nguyên Đán');
  assert.strictEqual(tet(2024), '2024-02-10');
  assert.strictEqual(tet(2025), '2025-01-29');
  assert.strictEqual(tet(2026), '2026-02-17');
  assert.strictEqual(tet(2027), '2027-02-06');
  assert.strictEqual(tet(2028), '2028-01-26');
  assert.strictEqual(yearInfo(2025)['2025-04-07'].hol, 'Giỗ Tổ Hùng Vương');
  assert.strictEqual(yearInfo(2025)['2025-10-06'].hol, 'Tết Trung Thu');
  assert.strictEqual(yearInfo(2027)['2027-02-05'].hol, 'Giao thừa');
  assert.strictEqual(yearInfo(2027)['2027-09-02'].off, true);
  assert.strictEqual(yearInfo(2027)['2027-02-06'].icon, '🧧');
  console.log('lunar ok');
}
