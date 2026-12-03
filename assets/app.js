/* KIS Stock Tracker — 한국투자증권 Open API 잔고·등락 선형 차트 */
(() => {
  'use strict';

  const LS = {
    url: 'kis.sb.url',
    key: 'kis.sb.key',
    token: 'kis.sb.token',
    theme: 'kis.theme',
    bannerClosed: 'kis.banner.closed',
    mode: 'kis.account.mode',
  };

  const state = {
    mode: 'sample',
    connected: false,
    account: null,     // { is_mock, has_kis }
    summary: null,
    holdings: [],
    snapshots: [],
    metric: 'eval',    // eval | rate
    period: 'month',
    market: 'all',
    sort: 'weight',
    loading: false,
    lastError: '',
  };

  const $ = (sel) => document.querySelector(sel);
  const el = {
    totalEval: $('#totalEval'),
    dayChange: $('#dayChange'),
    dayPct: $('#dayPct'),
    totalProfit: $('#totalProfit'),
    profitRate: $('#profitRate'),
    updatedAt: $('#updatedAt'),
    cashInfo: $('#cashInfo'),
    accountChip: $('#accountChip'),
    chart: $('#chart'),
    chartEmpty: $('#chartEmpty'),
    chartRange: $('#chartRange'),
    chartDelta: $('#chartDelta'),
    tooltip: $('#tooltip'),
    holdingList: $('#holdingList'),
    holdingEmpty: $('#holdingEmpty'),
    holdingCount: $('#holdingCount'),
    previewBanner: $('#previewBanner'),
    alertBanner: $('#alertBanner'),
    alertTitle: $('#alertTitle'),
    alertBody: $('#alertBody'),
    settingsModal: $('#settingsModal'),
    detailSheet: $('#detailSheet'),
    detailBody: $('#detailBody'),
    connStatus: $('#connStatus'),
    settingsMsg: $('#settingsMsg'),
    refreshBtn: $('#refreshBtn'),
  };

  /* ---------- format ---------- */
  const nf0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const fmtNum = (n, d = 0) => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
    return new Intl.NumberFormat('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n));
  };
  const fmtKRW = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : nf0.format(Math.round(Number(n))));
  const fmtSigned = (n) => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
    const v = Math.round(Number(n));
    return (v > 0 ? '+' : v < 0 ? '-' : '') + nf0.format(Math.abs(v));
  };
  const fmtPct = (n) => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
    const v = Number(n);
    return (v > 0 ? '+' : v < 0 ? '-' : '') + nf2.format(Math.abs(v)) + '%';
  };
  const compactKRW = (n) => {
    const v = Math.abs(n);
    if (v >= 100000000) return (n / 100000000).toFixed(1) + '억';
    if (v >= 10000) return Math.round(n / 10000) + '만';
    return nf0.format(Math.round(n));
  };
  const trendClass = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const KST_TZ = 'Asia/Seoul';
  const fmtTime = (iso) => {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('ko-KR', { timeZone: KST_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  };
  const fmtDate = (iso) => {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('ko-KR', { timeZone: KST_TZ, month: 'numeric', day: 'numeric' }).format(d);
  };
  const fmtDateTime = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return new Intl.DateTimeFormat('ko-KR', { timeZone: KST_TZ, month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  };

  /* ---------- theme ---------- */
  function applyTheme(theme) {
    const t = theme || localStorage.getItem(LS.theme) || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f2f4f6' : '#0b0d10');
  }
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(LS.theme, next);
    applyTheme(next);
    renderChart();
  }

  /* ---------- sample data ---------- */
  const FX_SAMPLE = 1388.5;
  const SAMPLE_HOLDINGS = [
    { market: 'KR', symbol: '005930', name: '삼성전자', qty: 120, price: 71800, prevClose: 70900, avg: 65200, currency: 'KRW' },
    { market: 'KR', symbol: '000660', name: 'SK하이닉스', qty: 30, price: 178500, prevClose: 173500, avg: 152000, currency: 'KRW' },
    { market: 'KR', symbol: '035420', name: 'NAVER', qty: 25, price: 214000, prevClose: 215800, avg: 228500, currency: 'KRW' },
    { market: 'KR', symbol: '005380', name: '현대차', qty: 15, price: 246500, prevClose: 245500, avg: 231000, currency: 'KRW' },
    { market: 'KR', symbol: '035720', name: '카카오', qty: 60, price: 41250, prevClose: 41800, avg: 48900, currency: 'KRW' },
    { market: 'US', symbol: 'AAPL', name: 'Apple', qty: 12, price: 271.42, prevClose: 269.75, avg: 232.1, currency: 'USD' },
    { market: 'US', symbol: 'NVDA', name: 'NVIDIA', qty: 20, price: 188.72, prevClose: 185.1, avg: 151.3, currency: 'USD' },
    { market: 'US', symbol: 'TSLA', name: 'Tesla', qty: 8, price: 421.55, prevClose: 429.0, avg: 392.0, currency: 'USD' },
  ];

  function buildSample() {
    const fx = FX_SAMPLE;
    const holdings = SAMPLE_HOLDINGS.map((h) => {
      const rate = h.market === 'US' ? fx : 1;
      const evalAmt = h.qty * h.price * rate;
      const purchase = h.qty * h.avg * rate;
      const profit = evalAmt - purchase;
      const dayRate = h.prevClose ? ((h.price - h.prevClose) / h.prevClose) * 100 : 0;
      const dayChange = h.qty * (h.price - h.prevClose) * rate;
      return {
        ...h,
        eval_amount: Math.round(evalAmt),
        eval_local: h.market === 'US' ? Math.round(h.qty * h.price * 100) / 100 : Math.round(evalAmt),
        purchase_amount: Math.round(purchase),
        profit: Math.round(profit),
        profit_rate: purchase ? (profit / purchase) * 100 : 0,
        day_rate: dayRate,
        day_change: Math.round(dayChange),
        price_krw: Math.round(h.price * rate),
      };
    });
    const totalEval = holdings.reduce((s, h) => s + h.eval_amount, 0);
    const totalPurchase = holdings.reduce((s, h) => s + h.purchase_amount, 0);
    const totalProfit = totalEval - totalPurchase;
    const dayChange = holdings.reduce((s, h) => s + h.day_change, 0);
    const prevEval = totalEval - dayChange;
    holdings.forEach((h) => { h.weight = totalEval ? (h.eval_amount / totalEval) * 100 : 0; });

    const summary = {
      total_eval: totalEval,
      total_purchase: totalPurchase,
      total_profit: totalProfit,
      profit_rate: totalPurchase ? (totalProfit / totalPurchase) * 100 : 0,
      day_change: dayChange,
      day_rate: prevEval ? (dayChange / prevEval) * 100 : 0,
      cash: 2140000,
      fx_rate: fx,
      markets: {
        kr: { count: holdings.filter((h) => h.market === 'KR').length, eval: holdings.filter((h) => h.market === 'KR').reduce((s, h) => s + h.eval_amount, 0) },
        us: { count: holdings.filter((h) => h.market === 'US').length, eval: holdings.filter((h) => h.market === 'US').reduce((s, h) => s + h.eval_amount, 0), currency: 'USD' },
      },
      recorded_at: new Date().toISOString(),
      is_sample: true,
    };

    const snapshots = sampleSnapshots(summary);
    return { summary, holdings, snapshots };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // KST 벽시계 기준 날짜 계산 (브라우저 타임존과 무관)
  function kstParts(ms = Date.now()) {
    const shifted = new Date(ms + 9 * 3600 * 1000);
    return {
      y: shifted.getUTCFullYear(),
      m: shifted.getUTCMonth() + 1,
      d: shifted.getUTCDate(),
      dow: shifted.getUTCDay(),
      hh: shifted.getUTCHours(),
      mm: shifted.getUTCMinutes(),
    };
  }
  const p2 = (v) => String(v).padStart(2, '0');
  function kstIso(y, m, d, hh, mm) {
    return `${y}-${p2(m)}-${p2(d)}T${p2(hh)}:${p2(mm)}:00+09:00`;
  }
  function kstTodayStartMs() {
    const t = kstParts();
    return Date.parse(kstIso(t.y, t.m, t.d, 0, 0));
  }

  function sampleSnapshots(summary) {
    const rnd = mulberry32(20261203);
    const out = [];
    const total = summary.total_eval;
    const purchase = summary.total_purchase;
    const today = kstParts();

    // 45일치 일별 종가 스냅샷 (주말 제외)
    let value = total * 0.925;
    const series = [];
    for (let i = 45; i >= 1; i--) {
      const ms = Date.now() - i * 864e5;
      const kp = kstParts(ms);
      if (kp.dow === 0 || kp.dow === 6) continue;
      const drift = ((total - value) / Math.max(1, i)) * 0.55;
      const shock = (rnd() - 0.5) * total * 0.018;
      value += drift + shock;
      series.push({ y: kp.y, m: kp.m, d: kp.d, v: Math.min(total * 1.03, Math.max(total * 0.9, value)) });
    }
    series.forEach((p, idx) => {
      const t = idx / Math.max(1, series.length - 1);
      p.v = p.v * (1 - t * 0.55) + total * (0.962 + 0.038 * t) * (t * 0.55);
      out.push({
        recorded_at: kstIso(p.y, p.m, p.d, 15, 30),
        total_eval: Math.round(p.v),
        total_purchase: purchase,
        profit_rate: purchase ? ((p.v - purchase) / purchase) * 100 : 0,
      });
    });

    // 오늘 장중 20분 간격 (09:00~15:30)
    const prevClose = total - summary.day_change;
    const intradayCount = 20;
    let v = prevClose;
    for (let i = 0; i <= intradayCount; i++) {
      const mins = 9 * 60 + i * 20;
      if (mins > 15 * 60 + 30) break;
      const target = prevClose + (summary.day_change * i) / intradayCount;
      v = i === 0 ? prevClose : v + (target - v) * 0.55 + (rnd() - 0.5) * total * 0.0022;
      if (i === intradayCount) v = total;
      out.push({
        recorded_at: kstIso(today.y, today.m, today.d, Math.floor(mins / 60), mins % 60),
        total_eval: Math.round(v),
        total_purchase: purchase,
        profit_rate: purchase ? ((v - purchase) / purchase) * 100 : 0,
      });
    }
    return out.sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
  }

  /* ---------- supabase ---------- */
  const sb = {
    url: () => (localStorage.getItem(LS.url) || window.KIS_CONFIG?.supabaseUrl || '').replace(/\/+$/, ''),
    key: () => localStorage.getItem(LS.key) || window.KIS_CONFIG?.supabaseAnonKey || '',
    token: () => localStorage.getItem(LS.token) || '',
    configured: () => !!(sb.url() && sb.key()),
  };

  async function callEdge(action, payload = {}, opts = {}) {
    const url = sb.url();
    if (!url) throw new Error('Supabase URL이 설정되지 않았어요.');
    const headers = {
      'Content-Type': 'application/json',
      apikey: sb.key(),
      Authorization: `Bearer ${sb.key()}`,
      'x-app-token': sb.token(),
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 45000);
    let res;
    try {
      res = await fetch(`${url}/functions/v1/kis-proxy`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, ...payload }),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
    if (!res.ok) {
      const msg = data?.error || data?.message || `요청 실패 (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    if (data && data.error) {
      const err = new Error(data.error);
      err.code = data.code;
      throw err;
    }
    return data;
  }

  /* ---------- data loading ---------- */
  async function loadAll({ silent = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    el.refreshBtn.classList.add('spinning');
    try {
      if (!sb.configured()) {
        useSample('연결 전');
        return;
      }
      try {
        const status = await callEdge('status', {}, { timeout: 20000 });
        state.connected = true;
        state.account = status;
      } catch (e) {
        if (e.status === 404) {
          useSample('프록시 미배포');
          showAlert('연결 안내', 'Supabase Edge Function(kis-proxy)이 아직 배포되지 않았어요. 샘플 화면을 보여드릴게요.');
          return;
        }
        if (e.status === 401) {
          useSample('토큰 불일치');
          showAlert('연결 안내', '앱 토큰이 서버와 맞지 않아요. 설정에서 앱 토큰을 확인하거나 새로 만들어 저장하세요.');
          return;
        }
        throw e;
      }

      if (!state.account?.has_kis) {
        useSample('KIS 키 미등록');
        if (sb.token()) {
          showAlert('KIS API 키를 등록하세요', '설정 → 한국투자증권 API에 App Key·App Secret·계좌번호를 넣으면 실제 잔고가 표시됩니다.');
        }
        return;
      }

      const [bal, snaps] = await Promise.all([
        callEdge('balance', {}),
        callEdge('snapshots', { limit: 800 }).catch(() => ({ snapshots: [] })),
      ]);
      if (!bal || !bal.summary) throw new Error('잔고 응답이 비어 있어요.');
      state.mode = 'live';
      state.summary = bal.summary;
      state.holdings = (bal.holdings || []).map((h) => ({
        ...h,
        weight: bal.summary.total_eval ? (h.eval_amount / bal.summary.total_eval) * 100 : 0,
      }));
      state.snapshots = snaps.snapshots || [];
      state.lastError = '';
      hideAlert();
      renderAll();
      togglePreviewBanner(false);
    } catch (e) {
      const msg = e?.name === 'AbortError' ? '응답 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.' : (e?.message || '알 수 없는 오류');
      state.lastError = msg;
      if (state.summary) {
        showAlert('실시간 조회 실패', msg);
      } else {
        useSample('연결 오류');
        showAlert('실시간 조회 실패', msg);
      }
    } finally {
      state.loading = false;
      el.refreshBtn.classList.remove('spinning');
    }
  }

  function useSample(reason) {
    const { summary, holdings, snapshots } = buildSample();
    state.mode = 'sample';
    state.summary = summary;
    state.holdings = holdings;
    state.snapshots = snapshots;
    state.account = null;
    renderAll();
    togglePreviewBanner(true);
    if (!reason) hideAlert();
  }

  function togglePreviewBanner(show) {
    const closed = localStorage.getItem(LS.bannerClosed) === '1';
    el.previewBanner.classList.toggle('hidden', !show || closed);
  }

  function showAlert(title, body) {
    el.alertTitle.textContent = title;
    el.alertBody.textContent = body;
    el.alertBanner.classList.remove('hidden');
  }
  function hideAlert() { el.alertBanner.classList.add('hidden'); }

  /* ---------- render ---------- */
  function renderAll() {
    renderSummary();
    renderChart();
    renderHoldings();
  }

  function renderSummary() {
    const s = state.summary;
    if (!s) return;
    el.totalEval.textContent = fmtKRW(s.total_eval);

    const dayCls = trendClass(s.day_change);
    el.dayChange.textContent = fmtSigned(s.day_change);
    el.dayChange.className = `cell-value ${dayCls}`;
    el.dayPct.textContent = fmtPct(s.day_rate);
    el.dayPct.className = `cell-sub ${dayCls}`;

    const pCls = trendClass(s.total_profit);
    el.totalProfit.textContent = fmtSigned(s.total_profit);
    el.totalProfit.className = `cell-value ${pCls}`;
    el.profitRate.textContent = fmtPct(s.profit_rate);
    el.profitRate.className = `cell-value ${pCls}`;

    el.updatedAt.textContent = `기준 ${fmtDateTime(s.recorded_at)}`;
    const foot = [];
    if (s.cash) foot.push(`예수금 ${fmtKRW(s.cash)}원`);
    if (s.fx_rate) foot.push(`환율 ${fmtNum(s.fx_rate, 2)}원/USD`);
    el.cashInfo.textContent = foot.join(' · ');

    if (state.mode === 'sample') {
      el.accountChip.textContent = '샘플';
      el.accountChip.className = 'chip';
    } else {
      el.accountChip.textContent = state.account?.is_mock ? '모의투자' : '실전 계좌';
      el.accountChip.className = 'chip live';
    }
  }

  const PERIOD_MS = { today: 0, week: 7 * 864e5, month: 30 * 864e5, all: Infinity };

  function periodPoints() {
    const list = (state.snapshots || []).filter((p) => p && p.total_eval != null);
    if (!list.length) return [];
    if (state.period === 'today') {
      const start = new Date(kstTodayStartMs());
      const today = list.filter((p) => new Date(p.recorded_at) >= start);
      if (today.length >= 2) return today;
      // 오늘 기록이 없으면 최근 1일치로 대체
      const cutoff = Date.now() - 864e5;
      return list.filter((p) => new Date(p.recorded_at) >= cutoff);
    }
    if (state.period === 'all') return list;
    const cutoff = Date.now() - PERIOD_MS[state.period];
    return list.filter((p) => new Date(p.recorded_at) >= cutoff);
  }

  function renderChart() {
    const svg = el.chart;
    const pts = periodPoints();
    const wrap = svg.parentElement;
    const W = Math.max(260, Math.floor(wrap.clientWidth || 320));
    const H = 190;
    const pad = { l: 44, r: 10, t: 16, b: 22 };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    if (!pts.length) {
      svg.innerHTML = '';
      el.chartEmpty.classList.remove('hidden');
      el.chartRange.textContent = '—';
      el.chartDelta.textContent = '—';
      el.chartDelta.className = 'chart-delta';
      return;
    }
    el.chartEmpty.classList.add('hidden');

    const isRate = state.metric === 'rate';
    const vals = pts.map((p) => (isRate ? Number(p.profit_rate) : Number(p.total_eval)));
    const tvals = pts.map((p) => new Date(p.recorded_at).getTime());

    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (min === max) { min -= isRate ? 0.5 : 10000; max += isRate ? 0.5 : 10000; }
    const padV = (max - min) * 0.18;
    min -= padV; max += padV;

    const n = vals.length;
    const xAt = (i) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
    const yAt = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);

    const rising = vals[n - 1] >= vals[0];
    const color = rising ? 'var(--up)' : 'var(--down)';
    const gid = rising ? 'gradUp' : 'gradDown';

    // 좌표
    const coords = vals.map((v, i) => [xAt(i), yAt(v)]);
    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${coords[n - 1][0].toFixed(1)},${H - pad.b} L${coords[0][0].toFixed(1)},${H - pad.b} Z`;

    // 3~4개 y 그리드
    let grid = '';
    for (let i = 0; i < 3; i++) {
      const v = min + ((max - min) * (i + 0.5)) / 3;
      const y = yAt(v).toFixed(1);
      grid += `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>`;
      const label = isRate ? `${v.toFixed(1)}%` : compactKRW(v);
      grid += `<text class="axis-label" x="${pad.l - 6}" y="${Number(y) + 3}" text-anchor="end">${esc(label)}</text>`;
    }

    // x 라벨
    const xLabelFor = (t) => (state.period === 'today' ? fmtTime(t) : fmtDate(t));
    let xlabels = '';
    [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).forEach((i, k) => {
      const x = xAt(i);
      const anchor = k === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
      xlabels += `<text class="axis-label" x="${x.toFixed(1)}" y="${H - 5}" text-anchor="${anchor}">${esc(xLabelFor(pts[i].recorded_at))}</text>`;
    });

    svg.innerHTML = `
      <defs>
        <linearGradient id="gradUp" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--up)" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="var(--up)" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="gradDown" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--down)" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="var(--down)" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}${xlabels}
      <path d="${areaPath}" fill="url(#${gid})" class="area"/>
      <path d="${linePath}" stroke="${color}" class="line"/>
      <line class="crosshair hidden" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}"/>
      <circle class="dot" cx="${coords[n - 1][0].toFixed(1)}" cy="${coords[n - 1][1].toFixed(1)}" r="3.6" fill="${color}"/>
      <rect class="hit" x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" fill="transparent"/>
    `;

    // 기간 요약
    el.chartRange.textContent = `${fmtDate(pts[0].recorded_at)} – ${fmtDate(pts[n - 1].recorded_at)} · ${n}개 기록`;
    const first = vals[0], last = vals[n - 1];
    if (isRate) {
      el.chartDelta.textContent = `${fmtPct(first)} → ${fmtPct(last)}`;
      el.chartDelta.className = `chart-delta ${trendClass(last - first)}`;
    } else {
      const diff = last - first;
      el.chartDelta.textContent = `${fmtSigned(diff)}원 (${fmtPct(first ? (diff / first) * 100 : 0)})`;
      el.chartDelta.className = `chart-delta ${trendClass(diff)}`;
    }

    // 툴팁 인터랙션
    const hit = svg.querySelector('.hit');
    const cross = svg.querySelector('.crosshair');
    if (hit) {
      const move = (ev) => {
        const rect = svg.getBoundingClientRect();
        const scaleX = W / rect.width;
        const x = (ev.clientX - rect.left) * scaleX;
        let idx = 0;
        let best = Infinity;
        for (let i = 0; i < n; i++) {
          const d = Math.abs(xAt(i) - x);
          if (d < best) { best = d; idx = i; }
        }
        showTooltip(idx, coords, pts, isRate, rect, svg, W);
      };
      hit.addEventListener('pointermove', move);
      hit.addEventListener('pointerdown', move);
      hit.addEventListener('pointerleave', hideTooltip);
    }

    function hideTooltip() {
      el.tooltip.classList.add('hidden');
      const c = svg.querySelector('.crosshair');
      if (c) c.classList.add('hidden');
    }
    function showTooltip(idx, coordsArr, points, rate, rect, svgEl, viewW) {
      const p = points[idx];
      const cx = coordsArr[idx][0];
      const px = (cx / viewW) * rect.width;
      el.tooltip.innerHTML = `<div class="tt-date">${esc(fmtDateTime(p.recorded_at))}</div>
        <div class="tt-val">${rate ? esc(fmtPct(p.profit_rate)) : esc(fmtKRW(p.total_eval) + '원')}</div>`;
      el.tooltip.style.left = `${px}px`;
      el.tooltip.style.top = `${Math.max(26, coordsArr[idx][1] * (rect.height / H))}px`;
      el.tooltip.classList.remove('hidden');
      const c = svgEl.querySelector('.crosshair');
      if (c) {
        c.setAttribute('x1', cx);
        c.setAttribute('x2', cx);
        c.classList.remove('hidden');
      }
    }
  }

  function filteredHoldings() {
    let list = state.holdings.slice();
    if (state.market !== 'all') list = list.filter((h) => h.market === state.market);
    const key = state.sort === 'dayrate' ? (h) => h.day_rate ?? -999
      : state.sort === 'profitrate' ? (h) => h.profit_rate ?? -999
      : (h) => h.eval_amount ?? 0;
    return list.sort((a, b) => key(b) - key(a));
  }

  function renderHoldings() {
    const list = filteredHoldings();
    el.holdingCount.textContent = String(list.length);
    el.holdingEmpty.classList.toggle('hidden', list.length > 0);
    if (!list.length) { el.holdingList.innerHTML = ''; return; }
    const maxWeight = Math.max(...state.holdings.map((h) => h.weight || 0), 1);
    el.holdingList.innerHTML = list.map((h, i) => {
      const cls = trendClass(h.day_rate);
      const plCls = trendClass(h.profit);
      const priceTxt = h.market === 'US'
        ? `$${fmtNum(h.price, 2)}`
        : `${fmtKRW(h.price)}원`;
      const evalMain = h.market === 'US'
        ? `<div class="h-eval">$${fmtNum(h.eval_local, 2)}</div><div class="h-krw">≈ ${fmtKRW(h.eval_amount)}원</div>`
        : `<div class="h-eval">${fmtKRW(h.eval_amount)}원</div>`;
      return `
      <li class="holding" data-idx="${i}" role="button" tabindex="0" aria-label="${esc(h.name)} 상세">
        <div class="h-left">
          <div class="h-name"><span class="mk">${h.market === 'US' ? '해외' : '국내'}</span>${esc(h.name)}</div>
          <div class="h-sub">${esc(h.symbol)} · ${fmtNum(h.qty, 0)}주 · ${priceTxt}</div>
        </div>
        <div class="h-right">
          ${evalMain}
          <div class="h-pl ${plCls}">${fmtSigned(h.profit)} (${fmtPct(h.profit_rate)})</div>
        </div>
        <div class="h-bar" aria-hidden="true"><i style="width:${Math.max(2, (h.weight / maxWeight) * 100).toFixed(1)}%"></i></div>
        <div class="h-badge-row" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;margin-top:6px">
          <span class="muted">비중 ${fmtNum(h.weight, 1)}%</span>
          <span class="badge ${cls}">${fmtPct(h.day_rate)}</span>
        </div>
      </li>`;
    }).join('');

    const items = el.holdingList.querySelectorAll('.holding');
    items.forEach((node) => {
      const open = () => openDetail(list[Number(node.dataset.idx)]);
      node.addEventListener('click', open);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
  }

  function openDetail(h) {
    if (!h) return;
    const priceTxt = h.market === 'US' ? `$${fmtNum(h.price, 2)}` : `${fmtKRW(h.price)}원`;
    const avgTxt = h.market === 'US' ? `$${fmtNum(h.avg, 2)}` : `${fmtKRW(h.avg)}원`;
    el.detailBody.innerHTML = `
      <div class="detail-title">
        <span class="mk" style="font-size:10px;color:var(--sub);border:0">${h.market === 'US' ? '해외' : '국내'}</span>
        <h3>${esc(h.name)}</h3>
        <span class="muted">${esc(h.symbol)}</span>
      </div>
      <div class="detail-price">${priceTxt}</div>
      <div class="${trendClass(h.day_rate)}" style="font-weight:700;font-size:13px">오늘 ${fmtPct(h.day_rate)} · ${fmtSigned(h.day_change)}원</div>
      <div class="detail-rows">
        <div class="detail-row"><span>보유수량</span><span>${fmtNum(h.qty, 0)}주</span></div>
        <div class="detail-row"><span>매입평균가</span><span>${avgTxt}</span></div>
        ${h.market === 'US' ? `<div class="detail-row"><span>외화 평가금액</span><span>$${fmtNum(h.eval_local, 2)}</span></div>` : ''}
        <div class="detail-row"><span>평가금액</span><span>${fmtKRW(h.eval_amount)}원</span></div>
        <div class="detail-row"><span>매입금액</span><span>${fmtKRW(h.purchase_amount)}원</span></div>
        <div class="detail-row"><span>평가손익</span><span class="${trendClass(h.profit)}">${fmtSigned(h.profit)}원 (${fmtPct(h.profit_rate)})</span></div>
        ${h.market === 'US' && state.summary?.fx_rate ? `<div class="detail-row"><span>적용 환율</span><span>${fmtNum(state.summary.fx_rate, 2)}원/USD</span></div>` : ''}
        <div class="detail-row"><span>포트폴리오 비중</span><span>${fmtNum(h.weight, 1)}%</span></div>
      </div>`;
    openModal(el.detailSheet);
  }

  /* ---------- modal ---------- */
  function openModal(node) {
    node.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeModal(node) {
    node.classList.add('hidden');
    document.body.style.overflow = '';
  }
  function closeAllModals() {
    document.querySelectorAll('.modal:not(.hidden)').forEach((m) => closeModal(m));
  }

  /* ---------- settings ---------- */
  let formMode = 'real';

  function genToken() {
    const arr = new Uint8Array(18);
    crypto.getRandomValues(arr);
    return 'kst_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function fillSettings() {
    $('#sbUrl').value = sb.url();
    $('#sbKey').value = sb.key();
    $('#appToken').value = sb.token();
    const k = state.account?.kis || {};
    $('#kisKey').value = k.app_key_masked || '';
    $('#kisSecret').value = '';
    $('#kisSecret').placeholder = k.has_secret ? '저장됨 · 변경하려면 새로 입력' : '••••••••';
    $('#cano').value = k.cano || '';
    $('#prdtCd').value = k.acnt_prdt_cd || '';
    formMode = k.is_mock ? 'mock' : 'real';
    setFormMode(formMode);
    renderConnStatus();
    setMsg('');
  }

  function setFormMode(mode) {
    formMode = mode;
    document.querySelectorAll('#settingsModal .seg-btn[data-mode]').forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function renderConnStatus() {
    const parts = [];
    if (!sb.configured()) {
      parts.push('<b>Supabase 미연결</b> · URL과 Anon Key를 입력하세요.');
    } else if (state.mode === 'live') {
      parts.push(`<b>연결됨</b> · ${state.account?.is_mock ? '모의투자' : '실전투자'} 계좌`);
      parts.push(`최근 조회 ${fmtDateTime(state.summary?.recorded_at)}`);
    } else if (state.account?.has_kis) {
      parts.push('<b>Supabase 연결됨</b> · KIS 키 등록됨');
    } else {
      parts.push('<b>Supabase 연결됨</b> · KIS API 키 미등록');
    }
    el.connStatus.innerHTML = parts.join('<br>');
  }

  function setMsg(text, kind = '') {
    if (!text) { el.settingsMsg.classList.add('hidden'); el.settingsMsg.textContent = ''; return; }
    el.settingsMsg.textContent = text;
    el.settingsMsg.className = `settings-msg ${kind}`;
    el.settingsMsg.classList.remove('hidden');
  }

  async function saveSettings() {
    const url = $('#sbUrl').value.trim().replace(/\/+$/, '');
    const key = $('#sbKey').value.trim();
    let token = $('#appToken').value.trim();
    if (!url || !key) { setMsg('Supabase URL과 Anon Key를 입력해 주세요.', 'err'); return; }
    if (!/^https:\/\/.+\.supabase\.co$/.test(url)) { setMsg('Project URL 형식을 확인해 주세요. (https://xxxx.supabase.co)', 'err'); return; }
    if (!token) { token = genToken(); $('#appToken').value = token; }

    localStorage.setItem(LS.url, url);
    localStorage.setItem(LS.key, key);
    localStorage.setItem(LS.token, token);
    localStorage.setItem(LS.mode, formMode);

    const kisKey = $('#kisKey').value.trim();
    const kisSecret = $('#kisSecret').value.trim();
    const cano = $('#cano').value.trim();
    const prdt = $('#prdtCd').value.trim();
    const looksMasked = kisKey.includes('•••') || kisKey.includes('****');
    const hasExisting = !!state.account?.has_kis;
    const newKey = kisKey && !looksMasked ? kisKey : '';
    const shouldSendKis = (newKey && kisSecret && cano && prdt) || (hasExisting && (newKey || kisSecret || cano || prdt));

    const saveBtn = $('#saveBtn');
    saveBtn.disabled = true;
    try {
      if (shouldSendKis) {
        setMsg('KIS 키를 저장하는 중…');
        await callEdge('save_config', {
          kis_app_key: newKey || undefined,
          kis_app_secret: kisSecret || undefined,
          cano: cano || undefined,
          acnt_prdt_cd: prdt || undefined,
          is_mock: formMode === 'mock',
        });
      }
      setMsg('저장했어요. 잔고를 불러오는 중…', 'ok');
      closeModal(el.settingsModal);
      state.summary = null;
      await loadAll();
      if (state.mode === 'live') setMsg('연결 완료! 실제 잔고를 표시하고 있어요.', 'ok');
    } catch (e) {
      setMsg(e?.message || '저장 중 오류가 발생했어요.', 'err');
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function testConnection() {
    const btn = $('#testBtn');
    btn.disabled = true;
    setMsg('연결을 확인하는 중…');
    const url = $('#sbUrl').value.trim().replace(/\/+$/, '');
    const key = $('#sbKey').value.trim();
    const token = $('#appToken').value.trim();
    if (!url || !key) { setMsg('Supabase URL과 Anon Key를 먼저 입력해 주세요.', 'err'); btn.disabled = false; return; }
    try {
      const res = await fetch(`${url}/functions/v1/kis-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`, 'x-app-token': token },
        body: JSON.stringify({ action: 'status' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) { setMsg('Edge Function은 응답했지만 앱 토큰이 맞지 않아요.', 'err'); }
      else if (!res.ok) { setMsg(`응답 오류: ${data.error || res.status}`, 'err'); }
      else if (data.has_kis) { setMsg('연결 정상 · KIS 키가 등록되어 있어요.', 'ok'); }
      else { setMsg('연결 정상 · 아직 KIS API 키가 등록되지 않았어요.', 'ok'); }
    } catch (e) {
      setMsg('Edge Function에 닿지 못했어요. URL·Key와 함수 배포 상태를 확인하세요.', 'err');
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- events ---------- */
  function bind() {
    $('#themeBtn').addEventListener('click', toggleTheme);
    el.refreshBtn.addEventListener('click', () => loadAll());
    $('#settingsBtn').addEventListener('click', () => { fillSettings(); openModal(el.settingsModal); });
    $('#settingsClose').addEventListener('click', () => closeModal(el.settingsModal));
    $('#bannerSetup').addEventListener('click', () => { fillSettings(); openModal(el.settingsModal); });
    $('#bannerClose').addEventListener('click', () => {
      localStorage.setItem(LS.bannerClosed, '1');
      el.previewBanner.classList.add('hidden');
    });
    $('#alertClose').addEventListener('click', hideAlert);
    $('#saveBtn').addEventListener('click', saveSettings);
    $('#testBtn').addEventListener('click', testConnection);
    $('#genToken').addEventListener('click', () => { $('#appToken').value = genToken(); });
    $('#toggleSecret').addEventListener('click', () => {
      const inp = $('#kisSecret');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('#toggleSecret').textContent = show ? '숨기기' : '보기';
    });

    document.querySelectorAll('#settingsModal .seg-btn[data-mode]').forEach((b) => {
      b.addEventListener('click', () => setFormMode(b.dataset.mode));
    });

    document.querySelectorAll('.modal [data-close]').forEach((node) => {
      node.addEventListener('click', () => closeModal(node.closest('.modal')));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllModals();
    });

    document.querySelectorAll('.seg-btn[data-metric]').forEach((b) => {
      b.addEventListener('click', () => {
        state.metric = b.dataset.metric;
        document.querySelectorAll('.seg-btn[data-metric]').forEach((x) => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderChart();
      });
    });

    document.querySelectorAll('.period-chip').forEach((b) => {
      b.addEventListener('click', () => {
        state.period = b.dataset.period;
        document.querySelectorAll('.period-chip').forEach((x) => x.classList.toggle('active', x === b));
        renderChart();
      });
    });

    document.querySelectorAll('.seg-btn[data-market]').forEach((b) => {
      b.addEventListener('click', () => {
        state.market = b.dataset.market;
        document.querySelectorAll('.seg-btn[data-market]').forEach((x) => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderHoldings();
      });
    });

    $('#sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderHoldings();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderChart, 150);
    });

    // 스피너 스타일
    const style = document.createElement('style');
    style.textContent = `.spinning svg{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}`;
    document.head.appendChild(style);
  }

  /* ---------- boot ---------- */
  function boot() {
    applyTheme(localStorage.getItem(LS.theme) || null);
    bind();
    if (!sb.configured()) {
      useSample('연결 전');
      togglePreviewBanner(true);
      return;
    }
    loadAll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 테마 시스템 변경 반영 (사용자가 직접 고르지 않은 경우)
  window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', (e) => {
    if (!localStorage.getItem(LS.theme)) { applyTheme(e.matches ? 'light' : 'dark'); renderChart(); }
  });
})();
