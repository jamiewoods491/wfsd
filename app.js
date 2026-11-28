/* ============================================================
   srg.accs — client (LTC-only)
   ============================================================ */

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const money = n => '$' + Number(n).toFixed(2);
const fmtDate = ts => new Date(ts).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' });

let toastTimer;
function toast(msg, type) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (type === 'err' ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 3200);
}

async function copyText(txt, label) {
  try { await navigator.clipboard.writeText(txt); toast((label || 'Copied') + ' to clipboard'); }
  catch { toast('Copy failed', 'err'); }
}

/* ── api ──────────────────────────────────────────────────────── */
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}
async function apiUpload(path, fd) {
  const res = await fetch('/api' + path, { method: 'POST', credentials: 'include', body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data;
}

/* ── state ────────────────────────────────────────────────────── */
const state = {
  user: null,
  products: [],
  paymentMethods: [],
  cart: JSON.parse(localStorage.getItem('srg.cart') || '[]'),
  activeCat: 'All',
  storeQuery: '',
  storeSort: 'featured',
  adminTab: 'overview',
  adminData: { users: [], orders: [], stats: null, methods: [] },
  checkout: { methodId: null, coupon: null, couponLabel: null }
};

const saveCart = () => localStorage.setItem('srg.cart', JSON.stringify(state.cart));
const getCart  = () => state.cart;
const findProduct = id => state.products.find(p => p.id === id);
const findMethod  = id => state.paymentMethods.find(m => m.id === id);
const cartCount = () => getCart().reduce((s, i) => s + i.qty, 0);
const cartSubtotal = () => getCart().reduce((s, i) => {
  const p = findProduct(i.productId);
  return s + (p ? p.price * i.qty : 0);
}, 0);

/* ── loaders ──────────────────────────────────────────────────── */
async function loadSession() { try { state.user = (await api('/auth/me')).user; } catch { state.user = null; } }
async function loadProducts() { try { state.products = await api('/products'); } catch { state.products = []; } }
async function loadPaymentMethods() { try { state.paymentMethods = await api('/payment-methods'); } catch { state.paymentMethods = []; } }
async function loadAdminData() {
  if (!state.user || state.user.role !== 'admin') return;
  try {
    const [stats, users, orders, methods] = await Promise.all([
      api('/admin/stats'),
      api('/admin/users'),
      api('/admin/orders'),
      api('/admin/payment-methods')
    ]);
    state.adminData = { stats, users, orders, methods };
  } catch (e) { console.error(e); }
}

/* ── overlay manager ──────────────────────────────────────────── */
let lastFocus = null;
function syncLock() {
  const open = document.querySelector('.modal.open, .drawer.open');
  document.body.classList.toggle('locked', !!open);
}
function openModal(sel) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  if (!el) return;
  lastFocus = document.activeElement;
  $$('.modal.open').forEach(m => { if (m !== el) { m.classList.remove('open'); m.setAttribute('aria-hidden', 'true'); } });
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  syncLock();
  setTimeout(() => {
    const f = el.querySelector('[data-autofocus]') || el.querySelector('button, input, select, textarea, a[href]');
    if (f && f.focus) f.focus();
  }, 70);
}
function closeModals() {
  $$('.modal.open').forEach(m => { m.classList.remove('open'); m.setAttribute('aria-hidden', 'true'); });
  syncLock();
  stopCryptoPolling();
  if (lastFocus && document.contains(lastFocus)) { try { lastFocus.focus(); } catch {} }
}
function closeDrawer() {
  const d = $('#cartDrawer');
  d.classList.remove('open');
  d.setAttribute('aria-hidden', 'true');
  syncLock();
}
function closeAllOverlays() {
  closeModals();
  closeDrawer();
  $('#avatarWrap')?.classList.remove('open');
  $('#mobileNav')?.classList.remove('open');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeAllOverlays(); return; }
  if (e.key !== 'Tab') return;
  const m = document.querySelector('.modal.open');
  if (!m) return;
  const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', m).filter(el => !el.disabled && el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ── routing ──────────────────────────────────────────────────── */
const routes = { home: viewHome, store: viewStore, account: viewAccount, admin: viewAdmin };
function currentRoute() {
  const h = (location.hash || '').replace(/^#\/?/, '');
  return routes[h] ? h : 'home';
}
function go(route) {
  if (currentRoute() === route) { renderRoute(); return; }
  location.hash = '#/' + route;
}
window.addEventListener('hashchange', renderRoute);

async function renderRoute() {
  const route = currentRoute();
  if (route === 'admin') await loadAdminData();
  $('#view').innerHTML = routes[route]();
  renderHeader();
  renderCart();
  closeAllOverlays();
  window.scrollTo(0, 0);
  if (route === 'store') updateStoreGrid();
  if (route === 'account') hydrateAccount();
}

/* ── header ───────────────────────────────────────────────────── */
function renderHeader() {
  const u = state.user;
  const admin = u && u.role === 'admin';
  $('#adminLink')?.classList.toggle('hidden', !admin);
  $('#adminLinkMobile')?.classList.toggle('hidden', !admin);

  let right = '';
  if (u) {
    right += `
      <div class="avatar-wrap" id="avatarWrap">
        <button class="avatar" data-action="toggle-menu" aria-label="Account menu">${esc(u.name.charAt(0).toUpperCase())}</button>
        <div class="menu" role="menu">
          <div class="menu-head"><b>${esc(u.name)}</b><span>${esc(u.email)}</span></div>
          <button data-action="nav" data-route="account" role="menuitem">My account</button>
          ${admin ? '<button data-action="nav" data-route="admin" role="menuitem">Admin console</button>' : ''}
          <button class="danger" data-action="logout" role="menuitem">Log out</button>
        </div>
      </div>`;
  } else {
    right += `<button class="btn btn-ghost btn-sm" data-action="auth" data-mode="login">Log in</button>
              <button class="btn btn-primary btn-sm" data-action="auth" data-mode="signup">Sign up</button>`;
  }
  const n = cartCount();
  right += `
    <button class="icon-btn" data-action="open-cart" aria-label="Cart, ${n} item${n === 1 ? '' : 's'}">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.2l2.3 11.2a1.8 1.8 0 0 0 1.8 1.4h8.6a1.8 1.8 0 0 0 1.8-1.4L21 7H6"/></svg>
      ${n ? `<span class="badge" id="cartBadge">${n}</span>` : ''}
    </button>
    <button class="icon-btn mobile-toggle" data-action="toggle-mobile" aria-label="Menu">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>`;
  $('#navRight').innerHTML = right;
}

/* ── category art ─────────────────────────────────────────────── */
const CAT_ART = {
  'Streaming': { glyph:'▶',  from:'#7c3aed', to:'#db2777' },
  'Music':     { glyph:'♪',  from:'#7c3aed', to:'#0891b2' },
  'Gaming':    { glyph:'◈',  from:'#6d28d9', to:'#a855f7' },
  'Software':  { glyph:'</>', from:'#4c1d95', to:'#7c3aed' },
  'AI Tools':  { glyph:'✦',  from:'#a855f7', to:'#f472b6' }
};
function artStyle(cat) {
  const a = CAT_ART[cat] || { glyph:'◆', from:'#5b21b6', to:'#a855f7' };
  return { glyph: a.glyph, css: `background:linear-gradient(135deg,${a.from},${a.to})` };
}
function productArt(p) {
  if (p.icon) return `<div class="p-art"><img src="${esc(p.icon)}" alt="" loading="lazy"></div>`;
  const a = artStyle(p.category);
  return `<div class="p-art" style="${a.css}"><span class="glyph">${a.glyph}</span></div>`;
}

/* ── product card ─────────────────────────────────────────────── */
function productCard(p) {
  const low = p.stock > 0 && p.stock <= 15;
  const out = p.stock <= 0;
  const stockTxt = out ? 'Sold out' : (low ? p.stock + ' left' : 'In stock');
  const stockCls = out ? 'out' : (low ? 'low' : '');
  return `
    <article class="product" data-spot data-pid="${esc(p.id)}" tabindex="0" role="button" aria-label="${esc(p.name)} — view details">
      ${productArt(p)}
      <div class="p-top">
        <span class="tag">${esc(p.category)}</span>
        <span class="stock ${stockCls}"><i></i>${stockTxt}</span>
      </div>
      <h3>${esc(p.name)}</h3>
      <p class="p-sub">${esc(p.sub)}</p>
      <div class="p-bot">
        <div class="price">${money(p.price)} <s>${money(p.old)}</s></div>
        <button class="btn-add" data-action="add-cart" data-id="${esc(p.id)}" ${out ? 'disabled' : ''}>
          ${out ? 'Sold out' : 'Add to cart'}
        </button>
      </div>
    </article>`;
}

/* ── views ────────────────────────────────────────────────────── */
function viewHome() {
  const featured = state.products.slice().sort((a, b) => b.sold - a.sold).slice(0, 6);
  return `
  <section class="hero">
    <div class="wrap">
      <div class="eyebrow"><span class="pulse"></span>12,400+ orders delivered</div>
      <h1>Digital accounts, <span class="accent">delivered in seconds.</span></h1>
      <p class="hero-sub">Streaming, music, gaming, software and AI — verified premium accounts at a fraction of retail price. In your dashboard in under 60 seconds.</p>
      <div class="hero-cta">
        <button class="btn btn-primary" data-action="nav" data-route="store">Browse the store →</button>
        <button class="btn btn-ghost" data-action="auth" data-mode="signup">Create an account</button>
      </div>
      <div class="hero-trust"><span>Instant delivery</span><span>30-day warranty</span><span>Verified stock</span><span>LTC payments</span></div>
    </div>
  </section>
  <section class="section">
    <div class="wrap">
      <div class="sec-head">
        <div>
          <span class="sec-label">// best sellers</span>
          <h2>What everyone's buying</h2>
          <p>The most requested accounts this month — restocked daily and always warranty-backed.</p>
        </div>
        <button class="btn btn-ghost btn-sm" data-action="nav" data-route="store">View all products →</button>
      </div>
      <div class="grid">${featured.map(productCard).join('')}</div>
    </div>
  </section>
  <section class="section" style="padding-top:0">
    <div class="wrap">
      <div class="sec-head"><div><span class="sec-label">// how it works</span><h2>Three steps. Sixty seconds.</h2></div></div>
      <div class="steps">
        <div class="step"><span class="num">01 — SELECT</span><h4>Pick your product</h4><p>Browse the catalogue and add whatever you need to your cart. Every listing shows live stock.</p></div>
        <div class="step"><span class="num">02 — PAY WITH LTC</span><h4>Send Litecoin</h4><p>Check out and you'll see our LTC address, the exact amount, and a QR code. Scan and send.</p></div>
        <div class="step"><span class="num">03 — RECEIVE</span><h4>Get it instantly</h4><p>Once the Litecoin network confirms your payment, credentials unlock automatically — usually in 2–5 minutes.</p></div>
      </div>
    </div>
  </section>
  <section class="section" style="padding-top:0">
    <div class="wrap">
      <div class="cta-band">
        <h2>Stop overpaying for subscriptions.</h2>
        <p>Join 12,000+ customers getting the same premium access for a fraction of the price.</p>
        <button class="btn btn-primary" data-action="nav" data-route="store">Start shopping →</button>
      </div>
    </div>
  </section>`;
}

function viewStore() {
  const cats = ['All', ...new Set(state.products.map(p => p.category))];
  return `
  <section class="page">
    <div class="wrap">
      <div class="page-head">
        <span class="sec-label">// catalogue</span>
        <h1>The store</h1>
        <p>${state.products.length} products in stock right now. Every account is verified before it ships.</p>
      </div>
      <div class="store-tools">
        <div class="search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input id="storeSearch" type="search" placeholder="Search products, categories…" value="${esc(state.storeQuery)}" aria-label="Search products">
        </div>
        <select class="sel" id="storeSort" aria-label="Sort products">
          <option value="featured" ${state.storeSort === 'featured' ? 'selected' : ''}>Featured</option>
          <option value="price-asc" ${state.storeSort === 'price-asc' ? 'selected' : ''}>Price: low to high</option>
          <option value="price-desc" ${state.storeSort === 'price-desc' ? 'selected' : ''}>Price: high to low</option>
          <option value="name" ${state.storeSort === 'name' ? 'selected' : ''}>Name A–Z</option>
          <option value="stock" ${state.storeSort === 'stock' ? 'selected' : ''}>Most in stock</option>
        </select>
      </div>
      <div class="filters">
        ${cats.map(c => `<button class="chip ${c === state.activeCat ? 'active' : ''}" data-action="filter" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
      <p class="result-count" id="storeCount"></p>
      <div class="grid" id="storeGrid"></div>
    </div>
  </section>`;
}

function storeResults() {
  const q = state.storeQuery.trim().toLowerCase();
  let list = state.products.filter(p => {
    if (state.activeCat !== 'All' && p.category !== state.activeCat) return false;
    if (!q) return true;
    return (p.name + ' ' + p.sub + ' ' + p.category + ' ' + (p.description || '')).toLowerCase().includes(q);
  });
  switch (state.storeSort) {
    case 'price-asc': list.sort((a, b) => a.price - b.price); break;
    case 'price-desc': list.sort((a, b) => b.price - a.price); break;
    case 'name': list.sort((a, b) => a.name.localeCompare(b.name)); break;
    case 'stock': list.sort((a, b) => b.stock - a.stock); break;
    default: list.sort((a, b) => b.sold - a.sold);
  }
  return list;
}

function updateStoreGrid() {
  const grid = $('#storeGrid');
  const count = $('#storeCount');
  if (!grid) return;
  const list = storeResults();
  if (count) count.textContent = list.length === state.products.length
    ? list.length + ' products'
    : list.length + ' of ' + state.products.length + ' products';
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><h3>No matches</h3><p>Nothing fits that search. Try a different keyword or clear the filters.</p><button class="btn btn-ghost btn-sm" data-action="clear-search">Clear filters</button></div>`;
    return;
  }
  grid.innerHTML = list.map(productCard).join('');
}

function viewAccount() {
  const u = state.user;
  if (!u) {
    return `<section class="page"><div class="wrap"><div class="empty" style="margin-top:40px">
      <h3>You're not logged in</h3>
      <p>Log in to view your orders, copy your credentials and check out faster.</p>
      <button class="btn btn-primary" data-action="auth" data-mode="login">Log in</button>
      <button class="btn btn-ghost" data-action="auth" data-mode="signup" style="margin-left:8px">Sign up</button>
    </div></div></section>`;
  }
  return `<section class="page"><div class="wrap">
    <div class="page-head">
      <span class="sec-label">// my account</span>
      <h1>Hey, ${esc(u.name.split(' ')[0])}.</h1>
      <p>${esc(u.email)} · member since ${fmtDate(u.created_at)}</p>
    </div>
    <div id="accountOrders" class="panel"><div class="panel-head"><h3>Order history</h3></div><p style="color:var(--muted);font-size:13.5px">Loading orders…</p></div>
    <div style="margin-top:20px"><button class="btn btn-ghost btn-sm" data-action="logout">Log out</button></div>
  </div></section>`;
}

async function hydrateAccount() {
  const target = $('#accountOrders');
  if (!target) return;
  try {
    const orders = await api('/orders');
    const spent = orders.filter(o => o.status === 'completed').reduce((s, o) => s + o.total, 0);

    const stats = `
      <div class="stats">
        <div class="stat"><span class="k">Orders</span><div class="v">${orders.length}</div></div>
        <div class="stat"><span class="k">Total spent</span><div class="v">${money(spent)}</div></div>
        <div class="stat"><span class="k">Account type</span><div class="v" style="font-size:20px">${state.user.role === 'admin' ? 'Administrator' : 'Customer'}</div></div>
      </div>`;

    const body = orders.length ? `
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Order</th><th>Item</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${orders.map(o => `
            <tr>
              <td class="mono">${esc(o.number)}</td>
              <td>${esc(o.items[0] ? o.items[0].name : '—')}${o.items.length > 1 ? ' +' + (o.items.length - 1) : ''}</td>
              <td class="mono">${fmtDate(o.created_at)}</td>
              <td class="mono" style="color:var(--text)">${money(o.total)}</td>
              <td><span class="pill ${o.status}">${o.status}</span></td>
              <td><button class="btn-ghost" style="font-size:12px;padding:6px 11px;border-radius:7px" data-action="view-order" data-id="${esc(o.id)}">Details</button></td>
            </tr>`).join('')}
        </tbody>
      </table></div>` : `<div class="empty" style="padding:44px 20px"><h3>No orders yet</h3><p>Grab something from the store and it'll show up here with credentials attached.</p><button class="btn btn-primary btn-sm" data-action="nav" data-route="store">Browse store</button></div>`;

    target.outerHTML = `
      ${stats}
      <div class="panel">
        <div class="panel-head">
          <h3>Order history</h3>
          ${state.user.role === 'admin' ? '<button class="btn btn-ghost btn-sm" data-action="nav" data-route="admin">Admin console →</button>' : ''}
        </div>
        ${body}
      </div>`;
  } catch (e) {
    target.innerHTML = `<p style="color:#fca5a5;font-size:13.5px">Could not load orders. ${esc(e.message)}</p>`;
  }
}

/* ── admin ────────────────────────────────────────────────────── */
function viewAdmin() {
  if (!state.user || state.user.role !== 'admin') {
    return `<section class="page"><div class="wrap"><div class="empty" style="margin-top:40px">
      <h3>Restricted area</h3><p>You need an administrator account to open the dashboard.</p>
      <button class="btn btn-primary" data-action="auth" data-mode="login">Log in as admin</button>
    </div></div></section>`;
  }
  const s = state.adminData.stats;
  const methods = state.adminData.methods;
  const tabs = [['overview','Overview'],['products','Products'],['orders','Orders'],['methods','Payment methods'],['users','Users']];

  return `
  <section class="page"><div class="wrap">
    <div class="page-head">
      <span class="sec-label">// admin console</span>
      <h1>Dashboard</h1>
      <p>Manage inventory, orders and accounts.</p>
    </div>

    ${s ? `
    <div class="stats">
      <div class="stat"><span class="k">Revenue</span><div class="v">${money(s.revenue)}</div><div class="d">completed only</div></div>
      <div class="stat"><span class="k">Orders</span><div class="v">${s.orders}</div><div class="d">${s.pending} pending</div></div>
      <div class="stat"><span class="k">Products</span><div class="v">${s.products}</div><div class="d">${s.stock} units in stock</div></div>
      <div class="stat"><span class="k">Users</span><div class="v">${s.users}</div><div class="d">${s.admins} admin</div></div>
    </div>` : ''}

    <div class="tabs" role="tablist">
      ${tabs.map(([k, l]) => `<button class="tab ${state.adminTab === k ? 'active' : ''}" data-action="admin-tab" data-tab="${k}" role="tab">${l}</button>`).join('')}
    </div>

    ${state.adminTab === 'overview' && s ? `
      <div class="panel">
        <div class="panel-head"><h3>Revenue — last 7 days</h3><span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--muted-2)">${money(s.chart.reduce((a,c)=>a+c.total,0))} total</span></div>
        <div class="chart-wrap"><div class="chart">
          ${s.chart.map(d => {
            const max = Math.max(...s.chart.map(x => x.total), 1);
            const pct = Math.max(4, (d.total / max) * 100);
            const day = new Date(d.date).toLocaleDateString('en-GB', { weekday:'short' }).slice(0,3);
            return `<div class="bar" style="height:${pct}%" title="${money(d.total)} — ${d.count} orders"><span>${day}</span></div>`;
          }).join('')}
        </div></div>
      </div>
      <div class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Recent orders</h3></div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead>
          <tbody>${state.adminData.orders.slice(0,5).map(o => `
            <tr><td class="mono">${esc(o.number)}</td><td>${esc(o.user_name || 'Guest')}</td><td class="mono" style="color:var(--text)">${money(o.total)}</td><td><span class="pill ${o.status}">${o.status}</span></td></tr>
          `).join('')}</tbody>
        </table></div>
      </div>` : ''}

    ${state.adminTab === 'products' ? `
      <div class="panel">
        <div class="panel-head"><h3>Inventory</h3></div>
        <div class="add-form">
          <input id="np-name" placeholder="Product name" type="text">
          <select id="np-cat">${['Streaming','Music','Gaming','Software','AI Tools'].map(c => `<option>${c}</option>`).join('')}</select>
          <input id="np-price" placeholder="Price" type="number" step="0.01" min="0">
          <input id="np-stock" placeholder="Stock" type="number" min="0">
          <button class="btn btn-primary btn-sm" data-action="add-product">Add product</button>
        </div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Icon</th><th>Actions</th></tr></thead>
          <tbody>
            ${state.products.map(p => `
              <tr>
                <td>
                  <div style="font-weight:600">${esc(p.name)}</div>
                  <div style="font-size:11.5px;color:var(--muted-2)">${esc(p.sub)}</div>
                </td>
                <td class="mono">${esc(p.category)}</td>
                <td><input class="tbl-input" type="number" step="0.01" min="0" value="${p.price}" data-edit-price="${p.id}"></td>
                <td><input class="tbl-input" type="number" min="0" value="${p.stock}" data-edit-stock="${p.id}"></td>
                <td>
                  <div class="icon-cell">
                    ${p.icon ? `<img src="${esc(p.icon)}" class="icon-thumb" alt="">` : `<div class="icon-thumb blank">◆</div>`}
                    <label class="btn-ghost" style="font-size:11.5px;padding:6px 10px;border-radius:7px;cursor:pointer">
                      Upload
                      <input type="file" accept="image/*" style="display:none" data-upload-product-icon="${p.id}">
                    </label>
                    ${p.icon ? `<button class="btn-danger" data-action="remove-icon" data-id="${p.id}">×</button>` : ''}
                  </div>
                </td>
                <td><button class="btn-danger" data-action="del-product" data-id="${p.id}">Delete</button></td>
              </tr>`).join('')}
          </tbody>
        </table></div>
      </div>` : ''}

    ${state.adminTab === 'orders' ? `
      <div class="panel">
        <div class="panel-head"><h3>All orders</h3></div>
        <input class="mini-input" id="adminOrderSearch" type="search" placeholder="Filter by order id, customer or item…">
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Order</th><th>Customer</th><th>Item</th><th>Total</th><th>Status</th><th>LTC / TX</th></tr></thead>
          <tbody id="adminOrderBody">
            ${state.adminData.orders.map(o => {
              const search = (o.number + ' ' + (o.user_name || 'guest') + ' ' + (o.items[0] ? o.items[0].name : '')).toLowerCase();
              const ltcLine = o.crypto_coin === 'LTC'
                ? (o.tx_hash
                    ? `<a href="${esc(o.explorerUrl || '#')}" target="_blank" rel="noopener" style="color:var(--purple-l);font-family:'JetBrains Mono';font-size:11px">view tx →</a>`
                    : `<span style="font-family:'JetBrains Mono';font-size:11px;color:var(--muted-2)">awaiting payment</span>`)
                : '—';
              return `<tr data-search="${esc(search)}">
                <td class="mono">${esc(o.number)}</td>
                <td>${esc(o.user_name || 'Guest')}</td>
                <td>${esc(o.items[0] ? o.items[0].name : '—')}</td>
                <td class="mono" style="color:var(--text)">${money(o.total)}</td>
                <td>
                  <select class="tbl-input" style="width:122px" data-order-status data-id="${esc(o.id)}">
                    ${['completed','pending','refunded'].map(s => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </td>
                <td>${ltcLine}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table></div>
      </div>` : ''}

    ${state.adminTab === 'methods' ? `
      <div class="panel">
        <div class="panel-head"><h3>Payment methods</h3></div>
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Method</th><th>Type</th><th>Enabled</th><th>Actions</th></tr></thead>
          <tbody>
            ${methods.map(m => `
              <tr>
                <td>
                  <div class="icon-cell">
                    ${m.icon ? `<img src="${esc(m.icon)}" class="icon-thumb" alt="">` : `<div class="icon-thumb blank">◆</div>`}
                    <div>
                      <div style="font-weight:600">${esc(m.name)}</div>
                      <div style="font-size:11.5px;color:var(--muted-2)">${esc(m.description)}</div>
                    </div>
                  </div>
                </td>
                <td class="mono">${esc(m.type)}</td>
                <td class="mono">${m.enabled ? 'yes' : 'no'}</td>
                <td>
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <label class="btn-ghost" style="font-size:11.5px;padding:6px 10px;border-radius:7px;cursor:pointer">
                      Icon
                      <input type="file" accept="image/*" style="display:none" data-upload-method-icon="${m.id}">
                    </label>
                    <button class="btn-ghost" style="font-size:11.5px;padding:6px 10px;border-radius:7px" data-action="toggle-method" data-id="${m.id}">${m.enabled ? 'Disable' : 'Enable'}</button>
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
        </table></div>
      </div>` : ''}

    ${state.adminTab === 'users' ? `
      <div class="panel">
        <div class="panel-head"><h3>Accounts</h3></div>
        <input class="mini-input" id="adminUserSearch" type="search" placeholder="Filter users…">
        <div class="tbl-wrap"><table class="tbl">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th></th></tr></thead>
          <tbody id="adminUserBody">
            ${state.adminData.users.map(u => `
              <tr data-search="${esc((u.name + ' ' + u.email + ' ' + u.role).toLowerCase())}">
                <td style="font-weight:600">${esc(u.name)}</td>
                <td class="mono">${esc(u.email)}</td>
                <td><span class="pill ${u.role}">${u.role}</span></td>
                <td class="mono">${fmtDate(u.created_at)}</td>
                <td>
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <button class="btn-ghost" style="font-size:12px;padding:7px 12px;border-radius:8px" data-action="toggle-role" data-id="${u.id}">
                      Make ${u.role === 'admin' ? 'user' : 'admin'}
                    </button>
                    ${u.id !== state.user.id ? `<button class="btn-danger" data-action="del-user" data-id="${u.id}">Remove</button>` : ''}
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
        </table></div>
      </div>` : ''}
  </div></section>`;
}

/* ── cart ─────────────────────────────────────────────────────── */
function renderCart() {
  const body = $('#cartBody');
  const foot = $('#cartFoot');
  if (!body || !foot) return;
  const cart = getCart();
  if (!cart.length) {
    body.innerHTML = `<div class="empty" style="border:none;background:none;padding:60px 10px"><h3>Cart is empty</h3><p style="margin-bottom:0">Add something from the store to get started.</p></div>`;
    foot.innerHTML = `<button class="btn btn-ghost btn-block" data-action="nav" data-route="store">Browse the store</button>`;
    return;
  }
  body.innerHTML = cart.map(i => {
    const p = findProduct(i.productId);
    if (!p) return '';
    return `<div class="cart-item">
      <div class="ci-info">
        <h5>${esc(p.name)}</h5>
        <span>${esc(p.category)} · ${money(p.price)} each</span>
        <div class="qty">
          <button data-action="dec" data-id="${p.id}" aria-label="Decrease">−</button>
          <span>${i.qty}</span>
          <button data-action="inc" data-id="${p.id}" aria-label="Increase">+</button>
          <button data-action="remove-item" data-id="${p.id}" style="margin-left:8px;width:auto;padding:0 8px;font-size:10px;letter-spacing:.08em;font-family:'JetBrains Mono',monospace;color:var(--muted)">REMOVE</button>
        </div>
      </div>
      <div class="ci-price">${money(p.price * i.qty)}</div>
    </div>`;
  }).join('');
  const n = cartCount();
  foot.innerHTML = `
    <div class="totals"><span>Subtotal · ${n} item${n === 1 ? '' : 's'}</span><b>${money(cartSubtotal())}</b></div>
    <button class="btn btn-primary btn-block" data-action="checkout">Checkout →</button>`;
}

function addToCart(productId, qty = 1) {
  const p = findProduct(productId);
  if (!p || p.stock <= 0) return;
  const q = Math.max(1, parseInt(qty, 10) || 1);
  const cart = getCart();
  const line = cart.find(i => i.productId === productId);
  if (line) {
    const next = Math.min(p.stock, line.qty + q);
    if (next === line.qty) return toast('No more stock available', 'err');
    line.qty = next;
  } else {
    cart.push({ productId, qty: Math.min(p.stock, q) });
  }
  saveCart();
  renderCart();
  renderHeader();
  const badge = $('#cartBadge');
  if (badge) { badge.classList.add('pop'); setTimeout(() => badge.classList.remove('pop'), 300); }
  toast(p.name + ' added to cart');
}

/* ── product modal ────────────────────────────────────────────── */
function openProduct(id) {
  const p = findProduct(id);
  if (!p) return;
  const out = p.stock <= 0;
  const feats = p.features && p.features.length ? p.features : ['Instant digital delivery', 'Verified working account', '30-day replacement warranty'];
  const art = p.icon
    ? `<div class="pm-art"><img src="${esc(p.icon)}" alt=""></div>`
    : (() => { const a = artStyle(p.category); return `<div class="pm-art" style="${a.css}"><span class="glyph">${a.glyph}</span></div>`; })();

  $('#productCard').innerHTML = `
    <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
    ${art}
    <span class="tag">${esc(p.category)}</span>
    <h3 class="pm-title" style="margin-top:12px">${esc(p.name)}</h3>
    <p class="pm-sub">${esc(p.description || p.sub)}</p>
    <ul class="pm-feats">${feats.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
    <div class="pm-foot">
      <div class="pm-price">${money(p.price)} <s>${money(p.old)}</s></div>
      <div class="pm-actions">
        <div class="stepper">
          <button data-action="pm-qty" data-d="-1" aria-label="Decrease">−</button>
          <span id="pmQty">1</span>
          <button data-action="pm-qty" data-d="1" aria-label="Increase">+</button>
        </div>
        <button class="btn btn-primary btn-sm" data-action="pm-add" data-id="${p.id}" ${out ? 'disabled' : ''} data-autofocus>
          ${out ? 'Sold out' : 'Add to cart'}
        </button>
      </div>
    </div>
    <p style="font-size:11.5px;color:var(--muted-2);margin-top:16px;font-family:'JetBrains Mono',monospace">
      ${out ? 'Out of stock — check back soon.' : p.stock + ' in stock · delivered after LTC confirmation'}
    </p>`;
  openModal('#productModal');
}

/* ── auth ─────────────────────────────────────────────────────── */
let authMode = 'login';
function setAuthTab(mode) {
  authMode = mode;
  $$('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.authtab === mode));
  $$('.signup-only').forEach(el => el.classList.toggle('hidden', mode !== 'signup'));
  $('#authTitle').textContent = mode === 'login' ? 'Welcome back' : 'Create your account';
  $('#authDesc').textContent = mode === 'login' ? 'Log in to track orders and check out faster.' : 'Sign up in seconds — no card required to browse.';
  $('#authSubmit').textContent = mode === 'login' ? 'Log in' : 'Create account';
  $('#authError').classList.remove('show');
  const hint = $('#pwHint');
  if (hint) hint.textContent = mode === 'signup' ? 'At least 8 characters, with a letter and a number.' : '';
}
function openAuth(mode) {
  setAuthTab(mode || 'login');
  $('#authForm').reset();
  openModal('#authModal');
}

$('#authForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const email = String(fd.get('email') || '').trim();
  const password = String(fd.get('password') || '');
  const name = String(fd.get('name') || '').trim();
  const err = $('#authError');
  const fail = msg => { err.textContent = msg; err.classList.add('show'); };

  try {
    if (authMode === 'signup') {
      const data = await api('/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) });
      state.user = data.user;
      toast('Welcome to srg.accs, ' + state.user.name.split(' ')[0] + '!');
    } else {
      const data = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      state.user = data.user;
      toast('Logged in as ' + state.user.name);
    }
    closeModals();
    await Promise.all([loadProducts(), loadPaymentMethods()]);
    renderRoute();
  } catch (e) {
    fail(e.message);
  }
});

/* ── checkout ─────────────────────────────────────────────────── */
function openCheckout() {
  const cart = getCart();
  if (!cart.length) return toast('Your cart is empty', 'err');
  if (!state.user) { closeDrawer(); openAuth('login'); return toast('Log in to complete your order', 'err');
  }
  if (!state.paymentMethods.length) return toast('No payment methods available', 'err');

  state.checkout.methodId = state.checkout.methodId || state.paymentMethods[0].id;
  state.checkout.coupon = null;
  state.checkout.couponLabel = null;
  renderCheckout();
  openModal('#checkoutModal');
}

function renderCheckout() {
  const cart = getCart();
  const subtotal = cartSubtotal();
  const methods = state.paymentMethods;

  $('#checkoutCard').innerHTML = `
    <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
    <h3 class="auth-title">Review your order</h3>
    <p class="auth-desc">Pay with Litecoin. Credentials unlock automatically once the network confirms your payment.</p>

    <div class="co-items">
      ${cart.map(i => {
        const p = findProduct(i.productId);
        if (!p) return '';
        return `<div class="co-item"><div><span class="n">${esc(p.name)}</span><span class="q">×${i.qty}</span></div><span class="p">${money(p.price * i.qty)}</span></div>`;
      }).join('')}
    </div>

    <div style="margin-bottom:8px;font-size:12px;color:var(--muted-2);font-family:'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase">Payment method</div>
    <div class="pm-list">
      ${methods.map(m => `
        <label class="pm-option ${state.checkout.methodId === m.id ? 'active' : ''}" data-action="select-method" data-id="${m.id}">
          <div class="pm-icon">${m.icon ? `<img src="${esc(m.icon)}" alt="">` : 'Ł'}</div>
          <div>
            <div class="pm-name">${esc(m.name)}</div>
            <div class="pm-desc">${esc(m.description)}</div>
          </div>
        </label>`).join('')}
    </div>

    <div class="coupon">
      <input id="couponInput" type="text" placeholder="Discount code" value="${esc(state.checkout.coupon || '')}">
      <button class="btn btn-ghost btn-sm" data-action="apply-coupon">Apply</button>
    </div>
    <p class="coupon-note ${state.checkout.coupon ? 'ok' : ''}" id="couponNote">
      ${state.checkout.coupon ? state.checkout.couponLabel || 'Coupon applied' : 'Try SRG10, WELCOME15 or PURPLE20'}
    </p>

    <div style="margin-top:18px">
      <div class="co-line"><span>Subtotal</span><span>${money(subtotal)}</span></div>
      <div class="co-line total"><span>Total</span><span>${money(subtotal)}</span></div>
    </div>

    <button class="btn btn-primary btn-block" style="margin-top:20px" data-action="place-order" data-autofocus>
      Continue to payment →
    </button>
  `;
}

async function applyCoupon() {
  const input = $('#couponInput');
  if (!input) return;
  const code = input.value.trim().toUpperCase();
  const note = $('#couponNote');
  if (!code) {
    state.checkout.coupon = null;
    note.textContent = 'Try SRG10, WELCOME15 or PURPLE20';
    note.className = 'coupon-note';
    renderCheckout();
    return;
  }
  try {
    const data = await api(`/coupons/validate?code=${encodeURIComponent(code)}&subtotal=${cartSubtotal()}`);
    state.checkout.coupon = data.code;
    state.checkout.couponLabel = data.label;
    renderCheckout();
    const n = $('#couponNote');
    if (n) { n.textContent = data.label + ' applied'; n.className = 'coupon-note ok'; }
    toast(data.label + ' applied');
  } catch (e) {
    state.checkout.coupon = null;
    renderCheckout();
    const n = $('#couponNote');
    if (n) { n.textContent = e.message; n.className = 'coupon-note bad'; }
  }
}

async function placeOrder() {
  if (!state.user) { closeModals(); openAuth('login'); return; }
  if (!state.cart.length) return;
  if (!state.checkout.methodId) return toast('Select a payment method', 'err');

  const method = findMethod(state.checkout.methodId);
  if (!method) return toast('Payment method not found', 'err');

  const btn = $('[data-action="place-order"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating order…'; }

  try {
    const items = state.cart.map(i => ({ productId: i.productId, qty: i.qty }));
    const coupon = state.checkout.coupon || null;

    /* ── the correct endpoint is /checkout, not /orders ─────── */
    const data = await api('/checkout', {
      method: 'POST',
      body: JSON.stringify({ items, paymentMethodId: method.id, coupon })
    });

    state.cart = [];
    saveCart();
    await loadProducts();
    renderCart();
    renderHeader();

    if (data.payment && data.payment.type === 'ltc') {
      showCryptoPayment(data);
    } else {
      showManualOrderSuccess(data.order, method);
    }
  } catch (e) {
    toast(e.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Continue to payment →'; }
  }
}

/* ── crypto payment modal ─────────────────────────────────────── */
let cryptoPollTimer = null;
let cryptoCountdownTimer = null;
let activeCryptoOrderId = null;

function stopCryptoPolling() {
  if (cryptoPollTimer) { clearTimeout(cryptoPollTimer); cryptoPollTimer = null; }
  if (cryptoCountdownTimer) { clearInterval(cryptoCountdownTimer); cryptoCountdownTimer = null; }
  activeCryptoOrderId = null;
}

function showCryptoPayment(data) {
  const { order, payment } = data;
  activeCryptoOrderId = order.id;

  $('#checkoutCard').innerHTML = `
    <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
    <span class="tag">Litecoin</span>
    <h3 class="auth-title" style="margin-top:12px">Pay with LTC</h3>
    <p class="auth-desc">Send the exact amount below. Your order confirms automatically once the network validates the payment.</p>

    <div style="display:grid;grid-template-columns:1fr auto;gap:16px;align-items:start;margin-bottom:16px">
      <div>
        <div style="font-family:'JetBrains Mono';font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted-2);margin-bottom:6px">Amount</div>
        <div style="font-family:'Space Grotesk';font-size:24px;font-weight:600;letter-spacing:-.02em">${esc(payment.amount)} LTC</div>
        <div style="font-family:'JetBrains Mono';font-size:11px;color:var(--muted-2);margin-top:2px">≈ ${money(payment.amountUsd)}</div>
        <button class="btn btn-ghost btn-sm" style="margin-top:10px" data-action="copy" data-copy="${esc(payment.amount)}" data-label="Amount">Copy amount</button>
      </div>
      <div style="border-radius:12px;overflow:hidden;border:1px solid rgba(168,85,247,.28);background:#fff;padding:6px">
        <img src="${esc(payment.qr)}" alt="LTC QR code" style="display:block;width:140px;height:140px">
      </div>
    </div>

    <div style="margin-bottom:16px">
      <div style="font-family:'JetBrains Mono';font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted-2);margin-bottom:6px">Send to this address</div>
      <div style="font-family:'JetBrains Mono';font-size:12px;color:#e2d3f7;word-break:break-all;padding:10px 12px;background:rgba(168,85,247,.06);border:1px solid rgba(168,85,247,.18);border-radius:8px;line-height:1.5">${esc(payment.address)}</div>
      <button class="btn btn-ghost btn-sm" style="margin-top:10px" data-action="copy" data-copy="${esc(payment.address)}" data-label="Address">Copy address</button>
    </div>

    <div id="cryptoStatus" style="padding:12px 14px;border-radius:10px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.28);font-size:13px;display:flex;align-items:center;gap:10px">
      <span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid rgba(251,191,36,.3);border-top-color:var(--amber);border-radius:50%;animation:spin .8s linear infinite"></span>
      <span>Waiting for payment…</span>
    </div>

    <p style="font-size:11.5px;color:var(--muted-2);margin-top:14px;font-family:'JetBrains Mono',monospace;line-height:1.7">
      Order <b style="color:var(--purple-l)">${esc(order.number)}</b><br>
      Expires in <span id="cryptoCountdown">30:00</span> · ${payment.minConfirmations} confirmation${payment.minConfirmations > 1 ? 's' : ''} required
    </p>

    <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
      <button class="btn btn-ghost btn-sm" style="flex:1" data-action="refresh-crypto-status">Check now</button>
      <button class="btn btn-ghost btn-sm" data-action="close-modal">Close</button>
    </div>
  `;

  const expiresAt = payment.reservedUntil || (Date.now() + (payment.reservationMinutes || 30) * 60 * 1000);
  startCountdown(expiresAt);
  startCryptoPolling(order.id);
}

function startCountdown(expiresAt) {
  if (cryptoCountdownTimer) clearInterval(cryptoCountdownTimer);
  const el = () => $('#cryptoCountdown');
  const tick = () => {
    const target = el();
    if (!target) { clearInterval(cryptoCountdownTimer); return; }
    const remaining = Math.max(0, expiresAt - Date.now());
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    target.textContent = `${m}:${String(s).padStart(2, '0')}`;
    if (remaining <= 0) { clearInterval(cryptoCountdownTimer); }
  };
  tick();
  cryptoCountdownTimer = setInterval(tick, 1000);
}

function startCryptoPolling(orderId) {
  if (cryptoPollTimer) clearTimeout(cryptoPollTimer);
  const poll = async () => {
    if (activeCryptoOrderId !== orderId) return;
    try {
      const data = await api('/orders/' + orderId);
      const order = data.order;
      if (order.status === 'completed') {
        stopCryptoPolling();
        renderCryptoSuccess(order);
        return;
      }
      if (order.status === 'refunded') {
        stopCryptoPolling();
        renderCryptoExpired(order);
        return;
      }
      /* still pending — schedule next poll */
      cryptoPollTimer = setTimeout(poll, 15000);
    } catch (e) {
      cryptoPollTimer = setTimeout(poll, 15000);
    }
  };
  cryptoPollTimer = setTimeout(poll, 8000);
}

function renderCryptoSuccess(order) {
  const deliveries = order.items.map(it => `
    <div class="delivery">
      <h5>${esc(it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}</h5>
      ${(it.credsList || []).map((c, idx) => `
        <div class="cred">
          <span class="k">${it.qty > 1 ? '#' + (idx+1) : 'Login'}</span>
          <span class="v">${esc(c.login)}</span>
          <button class="copy" data-action="copy" data-copy="${esc(c.login)}" data-label="Login">Copy</button>
        </div>
        <div class="cred">
          <span class="k">Pass</span>
          <span class="v">${esc(c.pass)}</span>
          <button class="copy" data-action="copy" data-copy="${esc(c.pass)}" data-label="Password">Copy</button>
        </div>`).join('')}
    </div>`).join('');

  $('#checkoutCard').innerHTML = `
    <button class="modal-x" data-action="close-checkout" aria-label="Close">✕</button>
    <div class="success-icon" aria-hidden="true">✓</div>
    <h3 class="success-title">Payment confirmed</h3>
    <p class="success-sub">Order ${esc(order.number)} — your credentials are ready.</p>
    ${deliveries}
    <div style="display:flex;gap:10px;margin-top:22px;flex-wrap:wrap">
      <button class="btn btn-primary" style="flex:1" data-action="go-account" data-autofocus>View in account</button>
      <button class="btn btn-ghost" data-action="close-checkout">Close</button>
    </div>`;
}

function renderCryptoExpired(order) {
  $('#checkoutCard').innerHTML = `
    <button class="modal-x" data-action="close-checkout" aria-label="Close">✕</button>
    <div class="success-icon" style="background:linear-gradient(135deg,rgba(248,113,113,.2),rgba(168,85,247,.1));border-color:rgba(248,113,113,.35);color:#fca5a5">⏱</div>
    <h3 class="success-title">Payment window expired</h3>
    <p class="success-sub">Order ${esc(order.number)} expired without a confirmed payment. Your stock has been released — no money was taken.</p>
    <div style="display:flex;gap:10px;margin-top:22px;flex-wrap:wrap">
      <button class="btn btn-primary" style="flex:1" data-action="nav" data-route="store">Back to store</button>
      <button class="btn btn-ghost" data-action="close-checkout">Close</button>
    </div>`;
}

/* ── manual order success (non-LTC methods, if any) ───────────── */
function showManualOrderSuccess(order, method) {
  const deliveries = order.items.map(it => `
    <div class="delivery">
      <h5>${esc(it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}</h5>
      <p style="font-size:12.5px;color:var(--muted);margin:0">Awaiting confirmation.</p>
      ${method && method.instructions ? `<p style="font-size:12px;color:#c4b9d6;margin-top:10px;line-height:1.6">${esc(method.instructions)}</p>` : ''}
    </div>`).join('');

  $('#checkoutCard').innerHTML = `
    <button class="modal-x" data-action="close-checkout" aria-label="Close">✕</button>
    <div class="success-icon" aria-hidden="true">⏳</div>
    <h3 class="success-title">Order received</h3>
    <p class="success-sub">Order ${esc(order.number)}. We'll confirm your payment shortly.</p>
    ${deliveries}
    <button class="btn btn-primary btn-block" style="margin-top:22px" data-action="go-account">View in account</button>`;
}

/* ── order details (from account page) ───────────────────────── */
async function openOrder(orderId) {
  try {
    const data = await api('/orders/' + orderId);
    const o = data.order;

    if (o.status === 'completed') {
      const deliveries = o.items.map(it => `
        <div class="delivery">
          <h5>${esc(it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}</h5>
          ${(it.credsList || []).map((c, idx) => `
            <div class="cred">
              <span class="k">${it.qty > 1 ? '#' + (idx+1) : 'Login'}</span>
              <span class="v">${esc(c.login)}</span>
              <button class="copy" data-action="copy" data-copy="${esc(c.login)}" data-label="Login">Copy</button>
            </div>
            <div class="cred">
              <span class="k">Pass</span>
              <span class="v">${esc(c.pass)}</span>
              <button class="copy" data-action="copy" data-copy="${esc(c.pass)}" data-label="Password">Copy</button>
            </div>`).join('')}
        </div>`).join('');

      $('#orderCard').innerHTML = `
        <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
        <span class="tag">completed</span>
        <h3 class="auth-title" style="margin-top:12px">${esc(o.number)}</h3>
        <p class="auth-desc">${fmtDate(o.created_at)} · ${o.items.reduce((s, i) => s + i.qty, 0)} item(s)</p>
        ${deliveries}
        <div style="margin-top:18px">
          <div class="co-line"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
          ${o.discount ? `<div class="co-line disc"><span>Discount${o.coupon ? ' (' + esc(o.coupon) + ')' : ''}</span><span>−${money(o.discount)}</span></div>` : ''}
          <div class="co-line total"><span>Total paid</span><span>${money(o.total)}</span></div>
        </div>
        ${o.tx_hash ? `<p style="font-size:11.5px;color:var(--muted-2);margin-top:14px;font-family:'JetBrains Mono'">TX: <a href="https://blockchair.com/litecoin/transaction/${esc(o.tx_hash)}" target="_blank" rel="noopener" style="color:var(--purple-l)">${esc(o.tx_hash.slice(0, 20))}…</a></p>` : ''}
        <button class="btn btn-ghost btn-block" style="margin-top:20px" data-action="close-modal">Done</button>`;
    } else if (o.status === 'pending' && o.crypto_coin === 'LTC' && data.payment) {
      /* resume the crypto payment modal */
      $('#orderCard').innerHTML = `
        <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
        <span class="tag">pending</span>
        <h3 class="auth-title" style="margin-top:12px">${esc(o.number)}</h3>
        <p class="auth-desc">Complete your Litecoin payment to unlock credentials.</p>
        <div style="margin-top:14px">
          <button class="btn btn-primary btn-block" data-action="resume-crypto" data-order-id="${esc(o.id)}">View payment details</button>
        </div>`;
      openModal('#orderModal');
      return;
    } else {
      $('#orderCard').innerHTML = `
        <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>
        <span class="tag ${o.status}">${esc(o.status)}</span>
        <h3 class="auth-title" style="margin-top:12px">${esc(o.number)}</h3>
        <p class="auth-desc">${fmtDate(o.created_at)}</p>
        <p style="font-size:13px;color:var(--muted)">This order is ${esc(o.status)}. If you paid recently, it may still be confirming on the Litecoin network.</p>
        <button class="btn btn-ghost btn-block" style="margin-top:20px" data-action="close-modal">Done</button>`;
    }
    openModal('#orderModal');
  } catch (e) { toast(e.message, 'err'); }
}

async function resumeCryptoPayment(orderId) {
  try {
    const data = await api('/orders/' + orderId);
    showCryptoPayment(data);
    openModal('#checkoutModal');
  } catch (e) { toast(e.message, 'err'); }
}

/* ── global events ────────────────────────────────────────────── */
document.addEventListener('click', async e => {
  const tab = e.target.closest('[data-authtab]');
  if (tab) { setAuthTab(tab.dataset.authtab); return; }

  const prod = e.target.closest('.product');
  if (prod && !e.target.closest('button')) { openProduct(prod.dataset.pid); return; }

  const pmOpt = e.target.closest('[data-action="select-method"]');
  if (pmOpt) {
    state.checkout.methodId = pmOpt.dataset.id;
    renderCheckout();
    return;
  }

  const t = e.target.closest('[data-action]');
  if (!t) {
    if (!$('#avatarWrap')?.contains(e.target)) $('#avatarWrap')?.classList.remove('open');
    return;
  }
  const a = t.dataset.action;

  switch (a) {
    case 'nav': go(t.dataset.route); break;
    case 'filter-go': state.activeCat = t.dataset.cat; state.storeQuery = ''; go('store'); break;
    case 'filter': state.activeCat = t.dataset.cat; renderRoute(); break;
    case 'clear-search': state.storeQuery = ''; state.activeCat = 'All'; renderRoute(); break;
    case 'auth': openAuth(t.dataset.mode || 'login'); break;
    case 'close-modal': closeModals(); break;
    case 'close-checkout': closeModals(); renderRoute(); break;
    case 'go-account': closeModals(); go('account'); break;
    case 'toggle-menu': $('#avatarWrap').classList.toggle('open'); break;
    case 'toggle-mobile': $('#mobileNav').classList.toggle('open'); break;
    case 'logout':
      try { await api('/auth/logout', { method: 'POST' }); } catch {}
      state.user = null;
      closeAllOverlays();
      renderRoute();
      toast('Logged out');
      break;
    case 'add-cart': addToCart(t.dataset.id, 1); break;
    case 'pm-qty': {
      const el = $('#pmQty'); if (!el) break;
      const d = parseInt(t.dataset.d, 10);
      const btn = t.closest('.stepper').querySelector('[data-action="pm-add"]');
      const p = btn ? findProduct(btn.dataset.id) : null;
      const max = p ? Math.max(1, p.stock) : 99;
      el.textContent = String(Math.min(max, Math.max(1, parseInt(el.textContent, 10) + d)));
      break;
    }
    case 'pm-add': {
      const q = parseInt(($('#pmQty') || {}).textContent, 10) || 1;
      addToCart(t.dataset.id, q);
      closeModals();
      break;
    }
    case 'open-cart': renderCart(); $('#cartDrawer').classList.add('open'); $('#cartDrawer').setAttribute('aria-hidden', 'false'); syncLock(); break;
    case 'close-cart': closeDrawer(); break;
    case 'inc': {
      const cart = getCart();
      const line = cart.find(i => i.productId === t.dataset.id);
      const p = findProduct(t.dataset.id);
      if (line && p && line.qty < p.stock) { line.qty++; saveCart(); renderCart(); renderHeader(); }
      else if (line && p) toast('Only ' + p.stock + ' in stock', 'err');
      break;
    }
    case 'dec': {
      let cart = getCart();
      const line = cart.find(i => i.productId === t.dataset.id);
      if (line) {
        line.qty--;
        if (line.qty <= 0) cart = cart.filter(i => i.productId !== t.dataset.id);
        state.cart = cart;
        saveCart();
        renderCart();
        renderHeader();
      }
      break;
    }
    case 'remove-item':
      state.cart = getCart().filter(i => i.productId !== t.dataset.id);
      saveCart();
      renderCart();
      renderHeader();
      break;
    case 'checkout': openCheckout(); break;
    case 'apply-coupon': applyCoupon(); break;
    case 'place-order': placeOrder(); break;
    case 'view-order': openOrder(t.dataset.id); break;
    case 'resume-crypto': closeModals(); resumeCryptoPayment(t.dataset.orderId); break;
    case 'refresh-crypto-status':
      if (activeCryptoOrderId) {
        try {
          const data = await api('/orders/' + activeCryptoOrderId);
          if (data.order.status === 'completed') { stopCryptoPolling(); renderCryptoSuccess(data.order); }
          else toast('Still waiting for payment…');
        } catch (err) { toast(err.message, 'err'); }
      }
      break;
    case 'copy': copyText(t.dataset.copy, t.dataset.label); break;
    case 'admin-tab': state.adminTab = t.dataset.tab; await loadAdminData(); renderRoute(); break;
    case 'add-product': {
      const name = $('#np-name')?.value.trim();
      const category = $('#np-cat')?.value;
      const price = parseFloat($('#np-price')?.value);
      const stock = parseInt($('#np-stock')?.value || '0', 10);
      if (!name || isNaN(price) || price < 0) return toast('Enter a name and valid price', 'err');
      try {
        await api('/products', { method: 'POST', body: JSON.stringify({ name, category, price, stock: isNaN(stock) ? 0 : stock, sub: category + ' · digital delivery', old: +(price * 2.2).toFixed(2) }) });
        await loadProducts();
        await loadAdminData();
        renderRoute();
        toast('Product added');
      } catch (e) { toast(e.message, 'err'); }
      break;
    }
    case 'del-product': {
      if (!confirm('Delete this product?')) break;
      try {
        await api(`/products/${t.dataset.id}`, { method: 'DELETE' });
        await loadProducts();
        await loadAdminData();
        renderRoute();
        toast('Product deleted');
      } catch (e) { toast(e.message, 'err'); }
      break;
    }
    case 'remove-icon':
      try {
        await api(`/products/${t.dataset.id}/icon`, { method: 'DELETE' });
        await loadProducts();
        await loadAdminData();
        renderRoute();
        toast('Icon removed');
      } catch (e) { toast(e.message, 'err'); }
      break;
    case 'toggle-method': {
      const m = state.adminData.methods.find(x => x.id === t.dataset.id);
      if (!m) break;
      try {
        await api(`/payment-methods/${m.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !m.enabled }) });
        await loadPaymentMethods();
        await loadAdminData();
        renderRoute();
        toast('Method updated');
      } catch (e) { toast(e.message, 'err'); }
      break;
    }
    case 'toggle-role': {
      const u = state.adminData.users.find(x => x.id === t.dataset.id);
      if (!u) break;
      const nextRole = u.role === 'admin' ? 'user' : 'admin';
      try {
        await api(`/admin/users/${u.id}/role`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) });
        await loadAdminData();
        renderRoute();
        toast('Role updated');
      } catch (e) { toast(e.message, 'err'); }
      break;
    }
    case 'del-user': {
      if (!confirm('Remove this user?')) break;
      try {
        await api(`/admin/users/${t.dataset.id}`, { method: 'DELETE' });
        await loadAdminData();
        renderRoute();
        toast('User removed');
      } catch (e) { toast(e.message, 'err'); }
      break;
    }
  }
});

/* file uploads */
document.addEventListener('change', async e => {
  const el = e.target;

  if (el.matches('[data-upload-product-icon]')) {
    const file = el.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('icon', file);
    try {
      await apiUpload(`/products/${el.dataset.uploadProductIcon}/icon`, fd);
      await loadProducts();
      await loadAdminData();
      renderRoute();
      toast('Icon updated');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (el.matches('[data-upload-method-icon]')) {
    const file = el.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('icon', file);
    try {
      await apiUpload(`/payment-methods/${el.dataset.uploadMethodIcon}/icon`, fd);
      await loadPaymentMethods();
      await loadAdminData();
      renderRoute();
      toast('Method icon updated');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (el.matches('[data-edit-price]') || el.matches('[data-edit-stock]')) {
    const id = el.dataset.editPrice || el.dataset.editStock;
    const field = el.dataset.editPrice ? 'price' : 'stock';
    const v = parseFloat(el.value);
    if (isNaN(v) || v < 0) return;
    try {
      await api(`/products/${id}`, { method: 'PATCH', body: JSON.stringify({ [field]: field === 'stock' ? Math.floor(v) : v }) });
      await loadProducts();
      toast('Saved');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (el.matches('[data-order-status]')) {
    try {
      await api(`/admin/orders/${el.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ status: el.value }) });
      await loadAdminData();
      toast('Order updated');
    } catch (err) { toast(err.message, 'err'); }
    return;
  }

  if (el.id === 'storeSort') { state.storeSort = el.value; updateStoreGrid(); }
});

/* search inputs */
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'storeSearch') { state.storeQuery = el.value; updateStoreGrid(); return; }
  if (el.id === 'storeSort') { state.storeSort = el.value; updateStoreGrid(); return; }
  if (['adminProductSearch','adminOrderSearch','adminUserSearch'].includes(el.id)) {
    const q = el.value.trim().toLowerCase();
    const body = el.id === 'adminOrderSearch' ? $('#adminOrderBody') : el.id === 'adminUserSearch' ? $('#adminUserBody') : null;
    if (!body) return;
    Array.from(body.children).forEach(tr => {
      tr.style.display = !q || (tr.dataset.search || '').includes(q) ? '' : 'none';
    });
  }
});

/* keyboard */
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const card = e.target.closest && e.target.closest('.product');
  if (card && e.target === card) { e.preventDefault(); openProduct(card.dataset.pid); }
});

/* spotlight */
document.addEventListener('mousemove', e => {
  const el = e.target.closest('[data-spot]');
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
  el.style.setProperty('--my', (e.clientY - r.top) + 'px');
});

/* mobile nav */
document.addEventListener('click', e => {
  if (e.target.closest('#mobileNav [data-action="nav"]')) $('#mobileNav')?.classList.remove('open');
});

/* wave background */
(function wave() {
  const c = document.getElementById('wave');
  if (!c) return;
  const ctx = c.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, cols = 0, rows = 0, dpr = 1, t = 0, CELL = 30, GAP = 5, running = true, raf = null;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    c.width = Math.floor(W * dpr); c.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    CELL = W < 640 ? 22 : 30; GAP = W < 640 ? 4 : 5;
    let guard = 0;
    while ((W / CELL) * (H / CELL) > 4200 && guard++ < 40) { CELL += 4; GAP = Math.max(3, Math.round(CELL / 6)); }
    cols = Math.ceil(W / CELL) + 1; rows = Math.ceil(H / CELL) + 1;
  }
  function draw(time) {
    ctx.clearRect(0, 0, W, H);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const v = Math.sin(x * 0.26 - time * 2.1) + Math.sin(y * 0.31 + time * 1.35) + Math.sin((x + y) * 0.13 + time * 1.05);
      const n = (v + 3) / 6;
      const a = Math.pow(n, 3.4) * 0.95;
      if (a < 0.022) continue;
      const size = (CELL - GAP) * (0.5 + n * 0.5);
      const off = (CELL - GAP - size) / 2;
      const px = x * CELL + GAP / 2 + off, py = y * CELL + GAP / 2 + off;
      ctx.fillStyle = `hsla(${268 + n * 26},88%,${48 + n * 22}%,${a * 0.62})`;
      ctx.fillRect(px, py, size, size);
    }
  }
  function frame() { if (!running) return; t += 0.011; draw(t + window.scrollY * 0.0012); raf = requestAnimationFrame(frame); }
  window.addEventListener('resize', () => { resize(); if (reduce) draw(1.6); });
  document.addEventListener('visibilitychange', () => {
    if (reduce) return;
    if (document.hidden) { running = false; if (raf) cancelAnimationFrame(raf); }
    else if (!running) { running = true; frame(); }
  });
  resize();
  if (reduce) draw(1.6); else frame();
})();

/* ── boot ─────────────────────────────────────────────────────── */
(async () => {
  await Promise.all([loadSession(), loadProducts(), loadPaymentMethods()]);
  await renderRoute();
})();