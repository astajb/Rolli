(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // Ask before destructive forms.
  $$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => {
    if (!confirm(f.dataset.confirm)) e.preventDefault();
  }));
  // Forms that refresh as soon as an option changes.
  $$('form[data-autosubmit]').forEach((f) => f.addEventListener('change', () => f.submit()));

  // --- light / dark, switched in place ---------------------------------------------------
  $$('[data-theme-toggle]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    const root = document.documentElement;
    const dark = root.dataset.theme !== 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    document.cookie = `rolli_theme=${dark ? 'dark' : 'light'}; Path=/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax`;
    const meta = $('meta[name=theme-color]');
    if (meta) meta.content = dark ? '#14171C' : '#ffffff';
  }));

  // --- rolodex: arrow keys and swipes flip cards --------------------------------------------
  const deck = $('.deck');
  if (deck) {
    const go = (id) => { if (id && id !== '0') location.href = `/rolodex?c=${id}`; };
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(deck.dataset.prev);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(deck.dataset.next);
    });
    let x0 = null;
    deck.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    deck.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 60) go(dx > 0 ? deck.dataset.prev : deck.dataset.next);
      x0 = null;
    });
  }

  // --- contact card: switch style, copy the name or the whole address --------------------------
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    // Plain http:// on the home network has no clipboard API; this older way still works there.
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  }
  const envcard = $('.envcard');
  if (envcard) {
    const note = $('#envnote');
    const LABEL = { trad: 'Traditional', formal: 'Ultra formal', both: 'Both names', casual: 'Casual', family: 'Family', own: 'Your own wording' };
    $$('.copybtn', envcard).forEach((b) => b.addEventListener('click', async () => {
      const name = $('#envline').innerText.trim();
      const text = b.dataset.copy === 'all' ? [name, ...$('#envrest').innerText.split('\n').map((l) => l.trim()).filter(Boolean)].join('\n') : name;
      const span = $('span', b);
      const was = span.textContent;
      try {
        await copyText(text);
        b.classList.add('done'); span.textContent = b.dataset.copy === 'all' ? 'Address copied' : 'Copied';
      } catch {
        span.textContent = 'Press Ctrl+C';
        const r = document.createRange(); r.selectNodeContents($('#envline')); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }
      setTimeout(() => { b.classList.remove('done'); span.textContent = was; }, 1800);
    }));
    $$('.stylechips form', envcard).forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const style = f.elements.style.value;
      const res = await fetch(f.action, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ style }) });
      if (res.status === 401) { location.href = `/who?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
      if (!res.ok) return;
      const d = await res.json();
      $('#envline').textContent = d.lines[0] || d.envelope;
      const g = $('#greetline'); if (g) g.textContent = d.greeting ? `Dear ${d.greeting},` : '—';
      const h = $('#dname'); if (h) h.textContent = d.display;
      $$('.stylechips button', envcard).forEach((b) => { const on = b.dataset.style === d.style; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
      note.hidden = false;
      note.textContent = d.style === 'own' ? 'Back to your own wording.' : `${LABEL[d.style]} is now this contact's style for envelopes, mail merge and exports.`;
    }));
  }

  // --- contact form: kind, title suggestions, live envelope preview ---------------------------
  const cform = $('#cform');
  if (cform && window.RolliNames) {
    const N = window.RolliNames;
    const val = (n) => { const el = cform.elements[n]; return el ? (el.value || '') : ''; };
    const marital = $('#marital');
    const tip = $('#maritaltip');
    const titleSel = cform.elements.p1_title;
    let autoTitle = false;
    const data = () => {
      const kind = (cform.querySelector('input[name=kind]:checked') || {}).value || 'person';
      const c = { kind, couple_style: (cform.querySelector('input[name=couple_style]:checked') || {}).value || 'formal', display_name: val('display_name') };
      for (const n of [1, 2]) for (const k of ['title', 'first', 'middle', 'last', 'suffix']) c[`p${n}_${k}`] = val(`p${n}_${k}`);
      if (kind === 'family') { c.p1_last = val('family_last'); for (const k of ['title', 'first', 'middle', 'suffix']) c[`p1_${k}`] = ''; }
      if (kind === 'person') for (const k of ['title', 'first', 'middle', 'last', 'suffix']) c[`p2_${k}`] = '';
      return c;
    };
    const render = () => {
      const c = data();
      cform.dataset.kind = c.kind;
      const own = $('#envcustom').checked;
      $('#envown').hidden = !own;
      const typed = val('envelope_name');
      $('#envprev').textContent = own && typed ? typed : (N.envelope(c) || '—');
      const g = val('greeting') || N.greeting(c);
      $('#greetprev').textContent = g ? `Dear ${g},` : '—';
      cform.elements.greeting.placeholder = N.greeting(c) || '';
      $$('[data-example]', cform).forEach((el) => { el.textContent = N.envelope({ ...c, kind: 'couple', couple_style: el.dataset.example }) || '—'; });
    };
    if (marital) marital.addEventListener('change', () => {
      const m = N.MARITAL[marital.value];
      tip.textContent = m ? m.tip : 'Pick one and Rolli suggests the title. Her own preference always wins.';
      // Suggest a title, unless someone already picked one by hand.
      if (m && (!titleSel.value || autoTitle)) { titleSel.value = m.title; autoTitle = true; }
      render();
    });
    titleSel.addEventListener('change', () => { autoTitle = false; });
    cform.addEventListener('input', render);
    cform.addEventListener('change', render);
    render();
  }

  // --- contact list: ticked contacts survive clicking around ----------------------------
  const sel = $('#sel');
  if (sel) {
    const KEY = 'rolli-selected';
    const load = () => { try { return new Set(JSON.parse(sessionStorage.getItem(KEY) || '[]')); } catch { return new Set(); } };
    const save = (s) => { try { sessionStorage.setItem(KEY, JSON.stringify([...s])); } catch {} };
    const boxes = $$('input[name="ids"][form="sel"]');
    const all = $('#all');
    let picked = load();
    const shown = new Set(boxes.map((b) => b.value));

    const refresh = () => {
      $$('input[data-hidden-pick]', sel).forEach((i) => i.remove());
      for (const id of picked) {
        if (shown.has(id)) continue;
        const i = document.createElement('input');
        Object.assign(i, { type: 'hidden', name: 'ids', value: id });
        i.dataset.hiddenPick = '';
        sel.appendChild(i);
      }
      const n = picked.size;
      $$('[data-sel-label]').forEach((b) => {
        b.querySelector('span').textContent = n ? `${b.dataset.selLabel} (${n})` : `${b.dataset.selLabel} (all shown)`;
      });
      const count = $('#count');
      if (count) {
        const base = count.dataset.base || (count.dataset.base = count.textContent);
        count.innerHTML = n ? `${base} · <b>${n} ticked</b> · <button type="button" class="link small" id="clearsel">Clear</button>` : base;
        const c = $('#clearsel');
        if (c) c.onclick = () => { picked = new Set(); boxes.forEach((b) => { b.checked = false; }); save(picked); refresh(); };
      }
      if (all) all.checked = boxes.length > 0 && boxes.every((b) => b.checked);
    };
    boxes.forEach((b) => {
      b.checked = picked.has(b.value);
      b.addEventListener('change', () => { b.checked ? picked.add(b.value) : picked.delete(b.value); save(picked); refresh(); });
    });
    if (all) all.addEventListener('change', () => {
      boxes.forEach((b) => { b.checked = all.checked; all.checked ? picked.add(b.value) : picked.delete(b.value); });
      save(picked); refresh();
    });
    refresh();
  }

  // --- contact form: tap a tag to add it --------------------------------------------------
  const tagInput = $('#tags');
  $$('#tagpick [data-tag]').forEach((b) => b.addEventListener('click', () => {
    const cur = tagInput.value.split(',').map((t) => t.trim()).filter(Boolean);
    if (!cur.some((t) => t.toLowerCase() === b.dataset.tag.toLowerCase())) cur.push(b.dataset.tag);
    tagInput.value = cur.join(', ');
  }));

  // --- printing: log it, then open the browser's print dialog ------------------------------
  async function logPrint(kind, ids) {
    if (!ids) return;
    try {
      await fetch('/print-log', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, ids: ids.split(',').map(Number) }),
      });
    } catch {}
  }
  $$('[data-print]').forEach((b) => b.addEventListener('click', async () => {
    const kind = b.dataset.print;
    if (kind === 'test') {
      document.body.classList.add('testprint');
      window.print();
      setTimeout(() => document.body.classList.remove('testprint'), 500);
      return;
    }
    if (kind === 'letter' || kind === 'pdf') renderLetters();
    await logPrint(kind === 'envelope' ? 'envelope' : 'letter', b.dataset.ids);
    window.print();
  }));

  // --- mail merge --------------------------------------------------------------------------
  const dataEl = $('#mergedata');
  const body = $('#body');
  const lettersEl = $('#letters');
  let pos = 0;
  function renderLetters() {
    if (!dataEl || !body || !lettersEl) return;
    const { contacts } = JSON.parse(dataEl.textContent);
    const today = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
    lettersEl.replaceChildren(...contacts.map((c, i) => {
      const page = document.createElement('article');
      page.className = 'letter' + (i === pos ? ' on' : '');
      page.textContent = body.value.replace(/\{\s*([a-z_]+)\s*\}/gi, (m, k) => {
        const key = k.toLowerCase();
        if (key === 'today') return today;
        return Object.prototype.hasOwnProperty.call(c, key) ? (c[key] || '') : m;
      });
      return page;
    }));
    const lp = $('#lpos');
    if (lp) lp.textContent = contacts.length ? `Preview · ${pos + 1} of ${contacts.length}` : 'No contacts picked';
  }
  if (body && lettersEl) {
    body.addEventListener('input', renderLetters);
    $$('[data-field]').forEach((b) => b.addEventListener('click', () => {
      const tok = `{${b.dataset.field}}`;
      const s = body.selectionStart ?? body.value.length;
      body.setRangeText(tok, s, body.selectionEnd ?? s, 'end');
      body.focus();
      renderLetters();
    }));
    $$('[data-step]').forEach((b) => b.addEventListener('click', () => {
      const n = lettersEl.children.length;
      if (!n) return;
      pos = (pos + Number(b.dataset.step) + n) % n;
      renderLetters();
    }));
    renderLetters();
  }

  // --- import: drag and drop, and the live count on the preview -----------------------------
  const drop = $('.dropzone');
  if (drop) {
    const input = $('input[type=file]', drop);
    const label = $('b', drop);
    const show = () => { if (input.files[0]) label.textContent = input.files[0].name; };
    input.addEventListener('change', show);
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer.files.length) { input.files = e.dataTransfer.files; show(); }
    });
  }
  const importBtn = $('#importbtn');
  if (importBtn) {
    const acts = $$('[data-act]');
    const upd = () => {
      const n = acts.filter((s) => s.value !== 'skip').length;
      importBtn.textContent = `Import ${n} contact${n === 1 ? '' : 's'}`;
      importBtn.disabled = n === 0;
    };
    acts.forEach((s) => s.addEventListener('change', upd));
    upd();
  }
})();
