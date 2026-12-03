// Supabase Edge Function: kis-proxy
// 한국투자증권(KIS) Open API 잔고 조회 + 스냅샷 기록 프록시
// - x-app-token 헤더로 인증 (app_secrets)
// - service_role로 kis_credentials / kis_tokens / portfolio_snapshots 접근
// - 국내주식(TTTC8434R) + 해외주식(TTTS3012R, NASD/NYSE/AMEX) 통합 요약

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const REAL_BASE = "https://openapi.koreainvestment.com:9443";
const MOCK_BASE = "https://openapivts.koreainvestment.com:29443";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-app-token, authorization, apikey",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
const fail = (status: number, code: string, error: string) => json({ ok: false, code, error }, status);

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function db() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

type Creds = {
  app_key: string;
  app_secret: string;
  cano: string;
  acnt_prdt_cd: string;
  is_mock: boolean;
};

/* ---------------- 토큰 ---------------- */
async function getAccessToken(supa: any, creds: Creds): Promise<string> {
  const env = creds.is_mock ? "mock" : "real";
  const now = Date.now();

  const { data: cached } = await supa
    .from("kis_tokens")
    .select("access_token, expires_at")
    .eq("env", env)
    .maybeSingle();
  if (cached?.access_token && new Date(cached.expires_at).getTime() > now + 60_000) {
    return cached.access_token;
  }

  const base = creds.is_mock ? MOCK_BASE : REAL_BASE;
  const res = await fetch(`${base}/oauth2/tokenP`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      appkey: creds.app_key,
      appsecret: creds.app_secret,
    }),
  });
  const body = await res.json().catch(() => ({} as any));

  if (!res.ok || !body?.access_token) {
    // 1분 1회 발급 제한(EGW00133) 등: 아직 유효한 캐시 토큰이 있으면 사용
    if (cached?.access_token && new Date(cached.expires_at).getTime() > now) return cached.access_token;
    throw new Error(`KIS 토큰 발급 실패: ${body?.msg1 ?? body?.error_description ?? body?.error ?? res.status}`);
  }

  const ttl = Number(body.expires_in ?? 86400);
  const expiresAt = new Date(now + Math.max(600, ttl - 3600) * 1000).toISOString();
  await supa.from("kis_tokens").upsert(
    { env, access_token: body.access_token, expires_at: expiresAt, updated_at: new Date().toISOString() },
    { onConflict: "env" },
  );
  return body.access_token as string;
}

/* ---------------- 국내주식 잔고 ---------------- */
async function domesticBalance(base: string, creds: Creds, token: string) {
  const trId = creds.is_mock ? "VTTC8434R" : "TTTC8434R";
  const rows: any[] = [];
  let summaryRaw: any = null;
  let fk = "";
  let nk = "";

  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({
      CANO: creds.cano,
      ACNT_PRDT_CD: creds.acnt_prdt_cd,
      AFHR_FLPR_YN: "N",
      OFL_YN: "",
      INQR_DVSN: "02",
      UNPR_DVSN: "01",
      FUND_STTL_ICLD_YN: "N",
      FNCG_AMT_AUTO_RDPT_YN: "N",
      PRCS_DVSN: "01",
      CTX_AREA_FK100: fk,
      CTX_AREA_NK100: nk,
    });
    const res = await fetch(`${base}/uapi/domestic-stock/v1/trading/inquire-balance?${qs}`, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${token}`,
        appkey: creds.app_key,
        appsecret: creds.app_secret,
        tr_id: trId,
        custtype: "P",
      },
    });
    const body = await res.json().catch(() => ({} as any));
    if (body?.rt_cd && body.rt_cd !== "0") {
      throw new Error(`국내 잔고 조회 실패: ${body.msg1 ?? body.msg_cd ?? "알 수 없는 오류"}`);
    }
    const list = Array.isArray(body?.output1) ? body.output1 : [];
    rows.push(...list);
    if (Array.isArray(body?.output2) && body.output2[0]) summaryRaw = body.output2[0];
    const cont = res.headers.get("tr_cont") ?? "";
    if (!(cont === "M" || cont === "F") || list.length === 0) break;
    fk = body?.ctx_area_fk100 ?? "";
    nk = body?.ctx_area_nk100 ?? "";
    await sleep(120);
  }

  const holdings = rows
    .filter((r) => num(r.hldg_qty) > 0)
    .map((r) => {
      const qty = num(r.hldg_qty);
      const price = num(r.prpr);
      const evalAmt = num(r.evlu_amt) || qty * price;
      const purchase = num(r.pchs_amt) || qty * num(r.pchs_avg_pric);
      const profit = num(r.evlu_pfls_amt) || evalAmt - purchase;
      const profitRate = r.evlu_pfls_rt !== undefined && r.evlu_pfls_rt !== ""
        ? num(r.evlu_pfls_rt)
        : (purchase ? (profit / purchase) * 100 : 0);
      const dayChange = num(r.bfdy_cprs_icdc) * qty;
      const dayRate = num(r.fltt_rt);
      return {
        market: "KR",
        symbol: String(r.pdno ?? ""),
        name: String(r.prdt_name ?? r.pdno ?? ""),
        qty,
        price,
        currency: "KRW",
        price_krw: price,
        eval_amount: Math.round(evalAmt),
        eval_local: Math.round(evalAmt),
        purchase_amount: Math.round(purchase),
        profit: Math.round(profit),
        profit_rate: Number(profitRate.toFixed(2)),
        day_rate: Number(dayRate.toFixed(2)),
        day_change: Math.round(dayChange),
      };
    });

  return { holdings, summaryRaw };
}

/* ---------------- 해외주식 잔고 + 등락률 ---------------- */
const US_EXCHANGES = ["NASD", "NYSE", "AMEX"];
const PRICE_EXCD: Record<string, string> = { NASD: "NAS", NYSE: "NYS", AMEX: "AMS", SEHK: "HKS", TKSE: "TSE" };

async function overseasDailyRate(base: string, creds: Creds, token: string, excg: string, symbol: string) {
  try {
    const qs = new URLSearchParams({
      AUTH: "",
      EXCD: PRICE_EXCD[excg] ?? "NAS",
      SYMB: symbol,
    });
    const res = await fetch(`${base}/uapi/overseas-price/v1/quotations/price?${qs}`, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${token}`,
        appkey: creds.app_key,
        appsecret: creds.app_secret,
        tr_id: "HHDFS00000300", // 실전·모의 공통
        custtype: "P",
      },
    });
    const body = await res.json().catch(() => ({} as any));
    const out = body?.output ?? {};
    if (body?.rt_cd && body.rt_cd !== "0") return null;
    const sign = String(out.sign ?? "3");
    const absRate = Math.abs(num(out.rate));
    const rate = sign === "4" || sign === "5" ? -absRate : sign === "3" ? 0 : absRate;
    return { rate, diff: num(out.diff) * (rate < 0 ? -1 : 1), last: num(out.last), base: num(out.base) };
  } catch {
    return null;
  }
}

async function overseasBalance(base: string, creds: Creds, token: string, fxRate: number) {
  const trId = creds.is_mock ? "VTTS3012R" : "TTTS3012R";
  const rows: any[] = [];

  for (const excg of US_EXCHANGES) {
    let fk = "";
    let nk = "";
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({
        CANO: creds.cano,
        ACNT_PRDT_CD: creds.acnt_prdt_cd,
        OVRS_EXCG_CD: excg,
        TR_CRCY_CD: "USD",
        CTX_AREA_FK200: fk,
        CTX_AREA_NK200: nk,
      });
      const res = await fetch(`${base}/uapi/overseas-stock/v1/trading/inquire-balance?${qs}`, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${token}`,
          appkey: creds.app_key,
          appsecret: creds.app_secret,
          tr_id: trId,
          custtype: "P",
        },
      });
      const body = await res.json().catch(() => ({} as any));
      if (body?.rt_cd && body.rt_cd !== "0") {
        // 미국 거래소별로 계좌에 없으면 오류코드가 올 수 있음 → 해당 거래소는 건너뜀
        break;
      }
      const list = Array.isArray(body?.output1) ? body.output1 : [];
      list.forEach((r: any) => { if (num(r.ovrs_cblc_qty) > 0) rows.push({ ...r, _excg: excg }); });
      const cont = res.headers.get("tr_cont") ?? "";
      if (!(cont === "M" || cont === "F") || list.length === 0) break;
      fk = body?.ctx_area_fk200 ?? "";
      nk = body?.ctx_area_nk200 ?? "";
      await sleep(120);
    }
    await sleep(120);
  }

  const holdings: any[] = [];
  let i = 0;
  for (const r of rows) {
    const qty = num(r.ovrs_cblc_qty);
    const price = num(r.now_pric2);
    const evalLocal = num(r.ovrs_stck_evlu_amt) || qty * price;
    const purchaseLocal = num(r.frcr_pchs_amt1);
    const profitLocal = num(r.frcr_evlu_pfls_amt) || evalLocal - purchaseLocal;
    const profitRate = r.evlu_pfls_rt !== undefined && r.evlu_pfls_rt !== ""
      ? num(r.evlu_pfls_rt)
      : (purchaseLocal ? (profitLocal / purchaseLocal) * 100 : 0);

    let dayRate: number | null = null;
    let dayChangeLocal = 0;
    if (i < 15) { // 시세 API 호출은 최대 15종목 (초당 호출 제한 고려)
      const q = await overseasDailyRate(base, creds, token, r._excg, String(r.ovrs_pdno));
      await sleep(110);
      if (q) {
        dayRate = Number(q.rate.toFixed(2));
        dayChangeLocal = q.diff * qty;
      }
      i++;
    }

    holdings.push({
      market: "US",
      symbol: String(r.ovrs_pdno ?? ""),
      name: String(r.ovrs_item_name ?? r.ovrs_pdno ?? ""),
      qty,
      price,
      currency: String(r.tr_crcy_cd || "USD"),
      price_krw: Math.round(price * fxRate),
      eval_amount: Math.round(evalLocal * fxRate),
      eval_local: Math.round(evalLocal * 100) / 100,
      purchase_amount: Math.round(purchaseLocal * fxRate),
      profit: Math.round(profitLocal * fxRate),
      profit_local: Math.round(profitLocal * 100) / 100,
      profit_rate: Number(profitRate.toFixed(2)),
      day_rate: dayRate ?? 0,
      day_rate_known: dayRate !== null,
      day_change: Math.round(dayChangeLocal * fxRate),
      exchange: r._excg,
    });
  }

  return holdings;
}

/* ---------------- 환율 ---------------- */
async function getUsdKrw(supa: any): Promise<{ rate: number; fetched_at: string; source: string }> {
  const { data: cached } = await supa.from("fx_rates").select("rate, fetched_at").eq("base", "USD").maybeSingle();
  const fresh = cached && Date.now() - new Date(cached.fetched_at).getTime() < 6 * 3600 * 1000;
  if (fresh) return { rate: Number(cached.rate), fetched_at: cached.fetched_at, source: "cache" };

  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { headers: { accept: "application/json" } });
    const body = await res.json();
    const rate = Number(body?.rates?.KRW);
    if (Number.isFinite(rate) && rate > 500 && rate < 3000) {
      const fetchedAt = new Date().toISOString();
      await supa.from("fx_rates").upsert({ base: "USD", quote: "KRW", rate, fetched_at: fetchedAt }, { onConflict: "base" });
      return { rate, fetched_at: fetchedAt, source: "er-api" };
    }
  } catch { /* 아래 폴백 */ }

  if (cached) return { rate: Number(cached.rate), fetched_at: cached.fetched_at, source: "stale-cache" };
  return { rate: 1400, fetched_at: new Date().toISOString(), source: "fallback" };
}

/* ---------------- 핸들러 ---------------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "POST만 지원합니다.");

  let payload: any = {};
  try { payload = await req.json(); } catch { payload = {}; }
  const action = String(payload?.action ?? "");
  const token = req.headers.get("x-app-token") ?? "";
  const supa = db();

  // 앱 토큰 확인 (최초 설정 전에는 status/save_config만 허용)
  const { data: secret, error: secretErr } = await supa
    .from("app_secrets").select("app_token").maybeSingle();
  if (secretErr) return fail(500, "db_error", `DB 오류: ${secretErr.message}`);

  const hasToken = !!secret?.app_token;
  if (hasToken && token !== secret.app_token) {
    return fail(401, "bad_token", "앱 토큰이 올바르지 않습니다.");
  }
  if (!hasToken && action !== "status" && action !== "save_config") {
    return fail(428, "needs_setup", "먼저 설정을 저장해 앱 토큰을 등록하세요.");
  }

  try {
    if (action === "status") {
      const { data: creds } = await supa.from("kis_credentials").select("*").maybeSingle();
      const { data: last } = await supa
        .from("portfolio_snapshots").select("recorded_at, total_eval").order("recorded_at", { ascending: false }).limit(1).maybeSingle();
      if (!creds) {
        return json({ ok: true, has_kis: false, needs_setup: !hasToken, last_snapshot_at: last?.recorded_at ?? null });
      }
      const key = String(creds.app_key);
      return json({
        ok: true,
        has_kis: true,
        needs_setup: false,
        is_mock: !!creds.is_mock,
        kis: {
          app_key_masked: key.length > 10 ? `${key.slice(0, 6)}••••${key.slice(-4)}` : "••••",
          has_secret: !!creds.app_secret,
          cano: creds.cano,
          acnt_prdt_cd: creds.acnt_prdt_cd,
          is_mock: !!creds.is_mock,
        },
        last_snapshot_at: last?.recorded_at ?? null,
      });
    }

    if (action === "save_config") {
      const appKey = (payload.kis_app_key ?? "").trim();
      const appSecret = (payload.kis_app_secret ?? "").trim();
      const cano = (payload.cano ?? "").trim();
      const prdt = (payload.acnt_prdt_cd ?? payload.prdt_cd ?? "").trim() || "01";
      const isMock = !!payload.is_mock;

      if (!hasToken) {
        const newToken = String(payload.app_token ?? token ?? "").trim();
        if (newToken.length < 12) return fail(400, "bad_token", "앱 토큰이 필요합니다.");
        const { error } = await supa.from("app_secrets").upsert({ id: true, app_token: newToken }, { onConflict: "id" });
        if (error) return fail(500, "db_error", error.message);
      }

      const { data: existing } = await supa.from("kis_credentials").select("*").maybeSingle();
      const merged = {
        id: true,
        app_key: appKey || existing?.app_key,
        app_secret: appSecret || existing?.app_secret,
        cano: cano || existing?.cano,
        acnt_prdt_cd: prdt || existing?.acnt_prdt_cd || "01",
        is_mock: isMock,
        updated_at: new Date().toISOString(),
      };
      if (!merged.app_key || !merged.app_secret || !merged.cano) {
        return fail(400, "missing_fields", "App Key / App Secret / 계좌번호가 필요합니다.");
      }
      if (!/^\d{8}$/.test(String(merged.cano))) return fail(400, "bad_account", "계좌번호 앞 8자리를 확인하세요.");
      if (!/^\d{2}$/.test(String(merged.acnt_prdt_cd))) return fail(400, "bad_account", "계좌번호 뒤 2자리를 확인하세요.");

      const { error } = await supa.from("kis_credentials").upsert(merged, { onConflict: "id" });
      if (error) return fail(500, "db_error", error.message);

      // 계좌 설정이 바뀌면 캐시 토큰을 비움
      await supa.from("kis_tokens").delete().neq("env", "");
      return json({ ok: true, saved: true, is_mock: merged.is_mock, cano: merged.cano });
    }

    if (action === "balance") {
      const { data: creds } = await supa.from("kis_credentials").select("*").maybeSingle();
      if (!creds) return fail(400, "no_credentials", "KIS API 키가 등록되지 않았습니다.");

      const base = creds.is_mock ? MOCK_BASE : REAL_BASE;
      const token = await getAccessToken(supa, creds as Creds);
      const fx = await getUsdKrw(supa);

      const dom = await domesticBalance(base, creds as Creds, token);
      let us: any[] = [];
      let usError = "";
      try {
        us = await overseasBalance(base, creds as Creds, token, fx.rate);
      } catch (e) {
        usError = e instanceof Error ? e.message : String(e);
      }

      const holdings = [...dom.holdings, ...us];
      const totalEval = holdings.reduce((s, h) => s + h.eval_amount, 0);
      const totalPurchase = holdings.reduce((s, h) => s + h.purchase_amount, 0);
      const totalProfit = totalEval - totalPurchase;
      const dayChange = holdings.reduce((s, h) => s + h.day_change, 0);
      const prevEval = totalEval - dayChange;
      const cash = num(dom.summaryRaw?.dnca_tot_amt);

      const krEval = dom.holdings.reduce((s, h) => s + h.eval_amount, 0);
      const usEval = us.reduce((s, h) => s + h.eval_amount, 0);

      const summary = {
        total_eval: totalEval,
        total_purchase: totalPurchase,
        total_profit: totalProfit,
        profit_rate: totalPurchase ? Number(((totalProfit / totalPurchase) * 100).toFixed(2)) : 0,
        day_change: dayChange,
        day_rate: prevEval ? Number(((dayChange / prevEval) * 100).toFixed(2)) : 0,
        cash,
        fx_rate: fx.rate,
        fx_source: fx.source,
        markets: {
          kr: { count: dom.holdings.length, eval: krEval },
          us: { count: us.length, eval: usEval, currency: "USD" },
        },
        recorded_at: new Date().toISOString(),
        is_mock: !!creds.is_mock,
        us_error: usError || undefined,
      };

      const { error: insErr } = await supa.from("portfolio_snapshots").insert({
        recorded_at: summary.recorded_at,
        total_eval: Math.round(totalEval),
        total_purchase: Math.round(totalPurchase),
        total_profit: Math.round(totalProfit),
        profit_rate: summary.profit_rate,
        day_change: Math.round(dayChange),
        day_rate: summary.day_rate,
        cash: Math.round(cash),
        fx_rate: fx.rate,
        holdings_json: holdings,
        is_mock: !!creds.is_mock,
        source: "live",
      });

      if (Math.random() < 0.1) {
        supa.rpc("prune_snapshots").then(() => {}, () => {});
      }

      return json({ ok: true, summary, holdings, snapshot_saved: !insErr, snapshot_error: insErr?.message });
    }

    if (action === "snapshots") {
      const limit = Math.min(1000, Math.max(1, Number(payload.limit ?? 500)));
      const days = Number(payload.days ?? 0);
      let q = supa
        .from("portfolio_snapshots")
        .select("recorded_at, total_eval, total_purchase, total_profit, profit_rate, day_change, day_rate")
        .order("recorded_at", { ascending: false })
        .limit(limit);
      if (days > 0) q = q.gte("recorded_at", new Date(Date.now() - days * 864e5).toISOString());
      const { data, error } = await q;
      if (error) return fail(500, "db_error", error.message);
      return json({ ok: true, snapshots: (data ?? []).slice().reverse() });
    }

    return fail(400, "unknown_action", `알 수 없는 action: ${action}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail(502, "upstream_error", msg);
  }
});
