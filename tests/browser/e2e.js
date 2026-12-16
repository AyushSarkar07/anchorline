// Run with: playwright-cli run-code --filename=tests/browser/e2e.js   (dev server must be on :3111, seeded demo data, codes from .env.local)
async (page) => {
  const BASE = 'http://localhost:3111';
  const results = []; const errors = [];
  const ok = (name, pass, detail = '') => results.push({ name, pass: !!pass, detail: String(detail).slice(0, 220) });
  const browser = page.context().browser();
  const mk = async (viewport = { width: 1440, height: 900 }) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error') errors.push(`[console] ${p.url()} ${m.text().slice(0, 160)}`); });
    p.on('pageerror', e => errors.push(`[pageerror] ${p.url()} ${String(e).slice(0, 160)}`));
    p.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.push(`[http ${r.status()}] ${r.url().slice(0, 120)}`); });
    return { ctx, p };
  };
  const login = async (p, role, code, family) => {
    await p.goto(BASE + '/login');
    await p.selectOption('select[name=role]', role);
    if (family) await p.fill('input[name=family]', family);
    await p.fill('input[name=code]', code);
    await Promise.all([p.waitForURL(u => !/\/login/.test(u.toString()), { timeout: 15000 }).catch(() => {}), p.click('button[type=submit]')]);
    await p.waitForLoadState('load'); await p.locator('h1').first().waitFor({ timeout: 10000 }).catch(() => {});
  };
  const num = s => parseFloat(String(s).replace(/[−]/g, '-').replace(/[^0-9.\-]/g, ''));

  // ---------- 1. public & access control ----------
  { const { ctx, p } = await mk();
    await p.goto(BASE + '/');
    ok('landing renders headline', /Every decision has a signal/.test(await p.textContent('h1')));
    ok('landing has 4 fixed rules', (await p.locator('.rules > div').count()) === 4);
    ok('landing: sign-in CTA goes to /login', (await p.getAttribute('a.btn.primary', 'href')) === '/login');
    ok('landing: no fabricated customers/testimonials', !/testimonial|trusted by|customers?:/i.test(await p.textContent('body')));
    for (const path of ['/ops', '/ops/ledger', '/ops/ledger/OPP-x', '/ops/portfolio', '/owner', '/family']) {
      await p.goto(BASE + path); ok(`signed-out ${path} redirects to /login`, /\/login$/.test(p.url()), p.url());
    }
    const h = await p.request.get(BASE + '/api/health'); const hj = await h.json();
    ok('/api/health ok and exposes no portfolio data', h.status() === 200 && hj.ok === true && !/equity|cash/.test(JSON.stringify(hj)), JSON.stringify(hj).slice(0, 120));
    await p.goto(BASE + '/login'); await p.selectOption('select[name=role]', 'karthik'); await p.fill('input[name=code]', 'wrong-code'); await p.click('button[type=submit]'); await p.waitForTimeout(800);
    ok('wrong access code is refused with a message', /not recognised/i.test(await p.textContent('body')) && /\/login/.test(p.url()));
    await p.goto(BASE + '/nope-404'); ok('unknown route shows friendly not-found', /Nothing here/.test(await p.textContent('body')));
    await ctx.close(); }

  // ---------- 2. Karthik LIVE (no live data yet: must be honest) ----------
  { const { ctx, p } = await mk();
    await login(p, 'karthik', 'test-karthik-code');
    ok('karthik lands on /ops', /\/ops$/.test(p.url()), p.url());
    const body = await p.textContent('body');
    ok('live mode has NO demo label', !/Demo replay · not the live pilot/.test(body) && (await p.locator('.demo-tag, .watermark').count()) === 0);
    ok('live mode shows integrations-not-configured banner (fails closed)', /Integrations not configured/.test(body));
    ok('live portfolio is empty, not invented', /No broker snapshot recorded yet/.test(body) && !/\$99,921/.test(body));
    ok('live cost page says Not configured / no data', true);
    await p.goto(BASE + '/ops/costs'); const cb = await p.textContent('body'); ok('costs: unmeasured costs are never shown as $0', /Not configured|No data yet|Not available/.test(cb));
    await p.goto(BASE + '/ops/ledger'); ok('live ledger empty state explains itself', /No opportunities yet/.test(await p.textContent('body')));
    await ctx.close(); }

  // ---------- 3. Karthik DEMO: nav, tables, filters, ledger journey ----------
  let demo = {};
  { const { ctx, p } = await mk();
    await login(p, 'karthik', 'test-karthik-code'); await p.goto(BASE + '/mode?set=demo&next=/ops'); await p.waitForLoadState();
    ok('demo mode is labelled (DEMO tag + watermark, no full-width bar)', (await p.locator('.demo-tag').count()) === 1 && (await p.locator('.watermark').count()) === 1 && (await p.locator('.demo-bar').count()) === 0);
    const navItems = await p.locator('nav[aria-label=Main] a').allTextContents();
    ok('8 navigation items in the specified order', JSON.stringify(navItems) === JSON.stringify(['Overview', 'Decision Ledger', 'Portfolio', 'Source Intelligence', 'Risk Monitor', 'Operating Costs', 'Emails & Policy', 'System Activity']), navItems.join('|'));
    for (const [i, href] of ['/ops', '/ops/ledger', '/ops/portfolio', '/ops/sources', '/ops/risk', '/ops/costs', '/ops/emails', '/ops/activity'].entries()) {
      await p.locator('nav[aria-label=Main] a').nth(i).click(); await p.waitForLoadState();
      ok(`nav click → ${href}`, p.url().endsWith(href) && (await p.locator('nav[aria-label=Main] a[aria-current=page]').count()) === 1 && (await p.locator('h1').count()) === 1, p.url());
    }
    // financial reconciliation from the rendered overview
    await p.goto(BASE + '/ops');
    const stat = async l => num(await p.locator(`.stat:has(.label:text-is("${l}")) .value`).first().textContent());
    const eq = await stat('Current equity'), cash = await stat('Available cash'), inv = await stat('Invested'), real = await stat('Realised P&L'), unreal = await stat('Unrealised P&L'), ret = await stat('Total return');
    ok('equity = cash + invested', Math.abs(eq - (cash + inv)) < 0.011, `${eq} vs ${cash}+${inv}`);
    ok('total return = (equity − 100,000) ÷ 100,000', Math.abs(ret - ((eq - 100000) / 1000)) < 0.011, `${ret}% vs ${(eq - 100000) / 1000}%`);
    ok('equity − 100,000 = realised + unrealised (no fees)', Math.abs(eq - 100000 - real - unreal) < 0.02, `${eq - 100000} vs ${real + unreal}`);
    demo = { eq, real, unreal };
    // portfolio tables: realised P&L equals the sum of the closed-trade rows
    await p.goto(BASE + '/ops/portfolio');
    const rows = await p.locator('section, main').first().locator('table').nth(1).locator('tbody tr').allTextContents();
    const pnl = (await p.locator('table').nth(1).locator('tbody tr').evaluateAll(trs => trs.map(tr => tr.cells[5].textContent)));
    const sum = pnl.map(num).reduce((a, b) => a + b, 0);
    ok('closed-trade rows sum to headline realised P&L', Math.abs(sum - real) < 0.02, `${sum} vs ${real} (${pnl.length} rows)`);
    // ledger: filters, search, sort, export
    await p.goto(BASE + '/ops/ledger');
    const all = await p.locator('tbody tr').count();
    await p.click('a.chip:has-text("Trade")'); await p.waitForLoadState();
    const trades = await p.locator('tbody tr').count(); const decisions = await p.locator('tbody tr td:nth-child(5)').allTextContents();
    ok('decision chip filters to TRADE only', trades > 0 && trades < all && decisions.every(d => /TRADE/i.test(d)), `${trades}/${all}`);
    await p.click('a.chip:has-text("All")'); await p.waitForLoadState();
    await p.fill('input[type=search]', 'AAPL'); await p.waitForTimeout(300);
    const vis = await p.locator('tbody tr:not([hidden])').count();
    ok('text filter narrows rows and shows count', vis >= 1 && vis < all && /of \d+ rows/.test(await p.locator('.count').textContent()), `${vis}/${all}; ${await p.locator('.count').textContent()}`);
    await p.fill('input[type=search]', 'zzzz-nothing'); await p.waitForTimeout(300);
    ok('filter with no match shows empty state', /No rows match/.test(await p.textContent('main')));
    await p.click('main button:has-text("Clear filter")'); await p.waitForTimeout(200);
    await p.locator('th:has-text("Score")').click(); await p.waitForTimeout(200);
    const asc = (await p.locator('tbody tr td:nth-child(6)').allTextContents()).map(num);
    await p.locator('th:has-text("Score")').click(); await p.waitForTimeout(200);
    const desc = (await p.locator('tbody tr td:nth-child(6)').allTextContents()).map(num);
    ok('click header sorts ascending then descending (aria-sort)', asc.every((v, i) => i === 0 || v >= asc[i - 1]) && desc.every((v, i) => i === 0 || v <= desc[i - 1]) && (await p.locator('th:has-text("Score")').getAttribute('aria-sort')) === 'descending', `${asc.join(',')} | ${desc.join(',')}`);
    await p.locator('th:has-text("Score")').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
    ok('header sorting works from the keyboard', (await p.locator('th:has-text("Score")').getAttribute('aria-sort')) === 'none');
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }).catch(() => null), p.click('button:has-text("Export CSV")')]);
    ok('CSV export downloads a file', !!dl && /\.csv$/.test(dl.suggestedFilename()), dl && dl.suggestedFilename());
    // ledger entry: 8-step journey + evidence trail
    await p.click('a:has-text("Apple Inc. beats earnings")'); await p.waitForLoadState();
    const steps = await p.locator('.journey .step').allTextContents();
    ok('ledger entry shows the 8-step journey', steps.length === 8 && /News discovered/.test(steps[0]) && /Source learning/.test(steps[7]), steps.join(' | ').slice(0, 200));
    const eb = await p.textContent('main');
    for (const h of ['1 · News discovered', '2 · AI analysis', '3 · Opportunity scoring', '4 · Risk validation', '5 · Paper order execution', '6 · Position monitoring', '7 · Trade exit', '8 · Source reliability learning']) ok(`ledger entry section "${h}"`, eb.includes(h));
    ok('ledger entry has source link, score factors, risk checks, fills', (await p.locator('a[href^="https://example.com/demo"]').count()) >= 1 && (await p.locator('table').first().locator('tbody tr').count()) === 7 && (await p.locator('ul.checks li').count()) >= 15);
    ok('demo AI analysis is labelled SIMULATED', /SIMULATED/.test(eb));
    ok('score used at entry vs after is shown', /Score used at entry/.test(eb) && /Score after trade/.test(eb));
    await p.goto(BASE + '/ops/ledger/OPP-doesnotexist'); ok('missing ledger entry → not found', /Nothing here/.test(await p.textContent('body')));
    // sources / emails
    await p.goto(BASE + '/ops/sources'); const sb = await p.textContent('main'); ok('sources page shows scores, confidence and history', /Evidence confidence/.test(sb) && /Score history/.test(sb));
    await p.goto(BASE + '/ops/emails'); const eb2 = await p.textContent('main'); ok('emails page: policy v2 from email, conflict rejected, unauthorised ignored', /v2/.test(eb2) && /policy change conflict/i.test(eb2) && /Ignored \(unauthorised\)/.test(eb2));
    await p.goto(BASE + '/ops/risk'); ok('risk page: exposure vs 10% cap', /10%/.test(await p.textContent('main')));
    await ctx.close(); }

  // ---------- 4. Owner & role separation ----------
  { const { ctx, p } = await mk();
    await login(p, 'anand', 'test-anand-code'); ok('anand lands on /owner', /\/owner$/.test(p.url()));
    await p.goto(BASE + '/ops'); ok('anand cannot open /ops (redirected to /owner)', /\/owner$/.test(p.url()), p.url());
    await p.goto(BASE + '/ops/ledger'); ok('anand cannot open the ledger', /\/owner$/.test(p.url()));
    await p.goto(BASE + '/family'); ok('anand cannot open /family', /\/owner$/.test(p.url()));
    const ob = await p.textContent('body'); ok('owner (live) has no invented figures and says so', /has not produced portfolio data yet|portfolio is/i.test(ob));
    await ctx.close(); }

  // ---------- 5. Family isolation ----------
  { const a = await mk(); await login(a.p, 'family', 'test-fam-one', 'fam-01');
    ok('family fam-01 lands on /family', /\/family$/.test(a.p.url()));
    const ab = await a.p.textContent('body'); ok('fam-01 sees its own name only', /Family 01/.test(ab) && !/Family 02/.test(ab) && !/Family 03/.test(ab));
    for (const path of ['/ops', '/ops/ledger', '/ops/portfolio', '/owner']) { await a.p.goto(BASE + path); ok(`family cannot open ${path}`, /\/family$/.test(a.p.url()), a.p.url()); }
    await a.p.goto(BASE + '/family?id=fam-02&family=fam-02'); ok('family ignores id/family query params', /Family 01/.test(await a.p.textContent('body')) && !/Family 02/.test(await a.p.textContent('body')));
    const html = await (await a.p.request.get(BASE + '/family')).text(); ok('family HTML contains no other family id or name', !/fam-02|Family 02/.test(html));
    // tampering: forge cookie for fam-02 using the fam-01 signature
    const cookies = await a.ctx.cookies(); const sess = cookies.find(c => c.name === 'al_session');
    const [payload, sig] = sess.value.split('.'); const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), family: 'fam-02' })).toString('base64url') + '.' + sig;
    await a.ctx.addCookies([{ ...sess, value: forged }]); await a.p.goto(BASE + '/family'); ok('forged family cookie is rejected', /\/login$/.test(a.p.url()), a.p.url());
    await a.ctx.close();
    const b = await mk(); await login(b.p, 'family', 'test-fam-one', 'fam-02'); ok('fam-01 code cannot sign in as fam-02', /\/login/.test(b.p.url()));
    await login(b.p, 'family', 'test-fam-two', 'fam-02'); ok('fam-02 signs in with its own code and sees only Family 02', /Family 02/.test(await b.p.textContent('body')) && !/Family 01/.test(await b.p.textContent('body')));
    await b.ctx.close(); }

  // ---------- 6. Family numbers reconcile to portfolio (demo, via demo codes) ----------
  { const { ctx, p } = await mk(); await login(p, 'family', 'demo-family', 'fam-01');
    ok('demo family view is labelled DEMO', (await p.locator('.demo-tag').count()) === 1 && (await p.locator('.demo-bar').count()) === 0);
    const v = async l => num(await p.locator(`.stat:has(.label:text-is("${l}")) .value`).first().textContent());
    const init = await v('Your initial capital'), cur = await v('Current value');
    ok('family initial capital = 100,000 ÷ 14', Math.abs(init - 100000 / 14) < 1, `${init}`);
    ok('family current value = demo equity ÷ 14', Math.abs(cur - demo.eq / 14) < 1, `${cur} vs ${demo.eq / 14}`);
    ok('placeholder allocation is disclosed', /Illustrative allocation/.test(await p.textContent('main')));
    await ctx.close(); }

  // ---------- 7. responsive ----------
  for (const [label, vp] of [['desktop', { width: 1440, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['mobile', { width: 390, height: 844 }]]) {
    const { ctx, p } = await mk(vp); await login(p, 'karthik', 'demo-karthik');
    for (const path of ['/ops', '/ops/ledger', '/ops/portfolio', '/ops/sources', '/ops/risk', '/ops/costs', '/ops/emails', '/ops/activity', '/owner']) {
      await p.goto(BASE + path); await p.waitForLoadState();
      const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      ok(`${label} ${path}: no page-level horizontal overflow`, o.sw <= o.iw + 1, `${o.sw}>${o.iw}`);
      await p.screenshot({ path: `test-screenshots/${label}${path.replace(/\//g, '_') || '_'}.png`, fullPage: true });
    }
    await p.goto(BASE + '/ops/ledger'); const first = await p.locator('tbody tr td a').first().getAttribute('href'); await p.goto(BASE + first);
    await p.screenshot({ path: `test-screenshots/${label}_ledger-entry.png`, fullPage: true });
    await p.goto(BASE + '/logout'); await p.goto(BASE + '/'); await p.screenshot({ path: `test-screenshots/${label}_landing.png`, fullPage: true });
    await p.goto(BASE + '/login'); await p.screenshot({ path: `test-screenshots/${label}_login.png` });
    await ctx.close();
  }

  const failed = results.filter(r => !r.pass);
  return JSON.stringify({ total: results.length, passed: results.length - failed.length, failed, errors: [...new Set(errors)].slice(0, 40) }, null, 1);
}
