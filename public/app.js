(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // Ask before destructive forms.
  $$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => {
    if (!confirm(f.dataset.confirm)) e.preventDefault();
  }));
  // Forms that refresh as soon as an option changes.
  $$('form[data-autosubmit]').forEach((f) => f.addEventListener('change', () => f.submit()));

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
