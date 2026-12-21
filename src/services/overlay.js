// Floating panel injected into the PopSauce frame of the bot's Chrome: countdown + "don't answer" button.
// It runs inside the page (passed to frame.evaluate), so it must stay self-contained.
// Page -> Node: the buttons set window.__popsauceBotSkip / window.__popsauceBotNow to the question key,
// read by the game driver.
// Node -> page: the game driver calls window.__popsauceBotUI.set(state).
export function installOverlay() {
    if (window.__popsauceBotUI) return;

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;';
    try {
        const saved = JSON.parse(localStorage.getItem('popsauceBotOverlayPos'));
        if (saved) host.style.cssText = `position:fixed;left:${saved.left}px;top:${saved.top}px;z-index:2147483647;`;
    } catch { /* default position */ }

    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .pill { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 4px; border-radius: 999px;
                background: rgb(24 20 26 / .88); color: #f1ecf2; box-shadow: 0 4px 14px rgb(0 0 0 / .35);
                font: 600 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif; user-select: none;
                font-variant-numeric: tabular-nums; }
        .grip { cursor: grab; padding: 4px 2px 4px 6px; color: #8d8290; letter-spacing: -2px; }
        .grip:active { cursor: grabbing; }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: #8d8290; flex: none; }
        [data-mode="pending"] .dot, [data-mode="now"] .dot { background: #f2b84b; }
        [data-mode="sent"] .dot, [data-mode="found"] .dot { background: #6fcf97; }
        [data-mode="skipped"] .dot, [data-mode="notfound"] .dot, [data-mode="none"] .dot { background: #f2938c; }
        .text { min-width: 9.5em; }
        button { border: 0; border-radius: 999px; padding: 6px 12px; background: #d93a32; color: #fff;
                 font: inherit; cursor: pointer; }
        button:hover { background: #b9271f; }
        button.now { background: #2f8f57; }
        button.now:hover { background: #24754a; }
        button[hidden] { display: none; }
      </style>
      <div class="pill" data-mode="idle">
        <span class="grip" title="Déplacer">⋮⋮</span>
        <span class="dot"></span>
        <span class="text">Bot actif</span>
        <button type="button" class="now" hidden>Répondre maintenant</button>
        <button type="button" class="skip" hidden>Ne pas répondre</button>
      </div>`;
    document.documentElement.appendChild(host);

    const pill = root.querySelector('.pill');
    const text = root.querySelector('.text');
    const nowButton = root.querySelector('.now');
    const skipButton = root.querySelector('.skip');
    const labels = {
        now: 'Envoi dès que possible…',
        idle: 'Bot actif', skipped: 'Question ignorée', sent: 'Réponse envoyée',
        found: 'Bonne réponse !', notfound: 'Réponse non trouvée', none: 'Aucune proposition'
    };
    let state = { mode: 'idle' };

    function paint() {
        pill.dataset.mode = state.mode;
        nowButton.hidden = state.mode !== 'pending';
        skipButton.hidden = state.mode !== 'pending' && state.mode !== 'now';
        if (state.mode === 'pending') {
            const left = state.deadline - Date.now();
            text.textContent = left > 0
                ? `Réponse dans ${(left / 1000).toFixed(1).replace('.', ',')} s`
                : 'Recherche…';
        } else {
            text.textContent = labels[state.mode] ?? '';
        }
    }
    setInterval(() => { if (state.mode === 'pending') paint(); }, 100);

    // Keep the focus in the game's answer field
    for (const button of [nowButton, skipButton])
        button.addEventListener('mousedown', (event) => event.preventDefault());
    nowButton.addEventListener('click', () => {
        window.__popsauceBotNow = state.key;
        state = { mode: 'now', key: state.key };
        paint();
    });
    skipButton.addEventListener('click', () => {
        window.__popsauceBotSkip = state.key;
        state = { mode: 'skipped' };
        paint();
    });

    // Drag by the grip; the position is remembered
    const grip = root.querySelector('.grip');
    grip.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        grip.setPointerCapture(event.pointerId);
        const rect = host.getBoundingClientRect();
        const dx = event.clientX - rect.left, dy = event.clientY - rect.top;
        const move = (e) => {
            const left = Math.min(Math.max(0, e.clientX - dx), innerWidth - rect.width);
            const top = Math.min(Math.max(0, e.clientY - dy), innerHeight - rect.height);
            host.style.cssText = `position:fixed;left:${left}px;top:${top}px;z-index:2147483647;`;
        };
        const up = () => {
            grip.removeEventListener('pointermove', move);
            const r = host.getBoundingClientRect();
            localStorage.setItem('popsauceBotOverlayPos', JSON.stringify({ left: r.left, top: r.top }));
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up, { once: true });
    });

    window.__popsauceBotUI = { set(next) { state = next; paint(); } };
}
