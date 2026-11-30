/**
 * Panel stylesheet (browser half), inserted through the module's `styles`
 * builtin-equivalent: the client apply() inserts this once via a <style>
 * element, cleaned up with the plugin run. Class names are prefixed
 * `dsh-gpc-` and colors come from the active theme's CSS custom properties
 * so light and dark both render correctly.
 */

export const CSS = `
.dsh-gpc-root {
  --gpc-bg: var(--dsw-alias-bg-base, #ffffff);
  --gpc-surface: var(--dsw-alias-bg-layer-1, #fafafa);
  --gpc-surface-2: var(--dsw-alias-bg-layer-2, #f0f0f0);
  --gpc-overlay: var(--dsw-alias-bg-overlay, #ffffff);
  --gpc-border: var(--dsw-alias-border-l1, #e0e0e0);
  --gpc-border-strong: var(--dsw-alias-border-l2, #cccccc);
  --gpc-brand: var(--dsw-alias-brand-primary, #4f6ef7);
  --gpc-text: var(--dsw-alias-label-primary, #222222);
  --gpc-text-dim: var(--dsw-alias-label-secondary, #777777);
  --gpc-error: var(--dsw-alias-state-error-primary, #e5484d);
  --gpc-success: var(--dsw-alias-state-success-primary, #30a46c);
  --gpc-warn: var(--dsw-alias-state-warn-primary, #f5a623);
  --gpc-idle: var(--dsw-alias-state-idle-primary, #8f8f8f);
  --gpc-radius: 10px;
  --gpc-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--gpc-bg);
  color: var(--gpc-text);
  font-size: 13px;
  line-height: 1.5;
}

.dsh-gpc-topbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--gpc-border);
  flex: none;
}
.dsh-gpc-topbar-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 14px;
}
.dsh-gpc-topbar-sub {
  color: var(--gpc-text-dim);
  font-size: 12px;
}
.dsh-gpc-topbar-spacer { flex: 1; }

.dsh-gpc-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dsh-gpc-content { max-width: 980px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }

/* ---------- buttons & inputs ---------- */
.dsh-gpc-btn {
  appearance: none;
  border: 1px solid var(--gpc-border-strong);
  background: var(--gpc-surface);
  color: var(--gpc-text);
  border-radius: 7px;
  padding: 5px 12px;
  font-size: 12.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.dsh-gpc-btn:hover:not(:disabled) { background: var(--gpc-surface-2); }
.dsh-gpc-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.dsh-gpc-btn-primary { border-color: var(--gpc-brand); background: var(--gpc-brand); color: #fff; }
.dsh-gpc-btn-primary:hover:not(:disabled) { filter: brightness(1.06); background: var(--gpc-brand); }
.dsh-gpc-btn-danger { border-color: color-mix(in srgb, var(--gpc-error) 60%, var(--gpc-border-strong)); color: var(--gpc-error); }
.dsh-gpc-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--gpc-error) 10%, var(--gpc-surface)); }
.dsh-gpc-btn-success { border-color: color-mix(in srgb, var(--gpc-success) 60%, var(--gpc-border-strong)); color: var(--gpc-success); }
.dsh-gpc-btn-success:hover:not(:disabled) { background: color-mix(in srgb, var(--gpc-success) 10%, var(--gpc-surface)); }
.dsh-gpc-btn-small { padding: 2px 8px; font-size: 11.5px; border-radius: 6px; }

.dsh-gpc-input, .dsh-gpc-textarea, .dsh-gpc-select {
  appearance: none;
  border: 1px solid var(--gpc-border-strong);
  background: var(--gpc-overlay);
  color: var(--gpc-text);
  border-radius: 7px;
  padding: 5px 9px;
  font-size: 12.5px;
  font-family: inherit;
  width: 100%;
}
.dsh-gpc-textarea { min-height: 56px; resize: vertical; line-height: 1.45; }
.dsh-gpc-input:focus, .dsh-gpc-textarea:focus, .dsh-gpc-select:focus, .dsh-gpc-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--gpc-brand) 55%, transparent);
  outline-offset: -1px;
}
.dsh-gpc-field { display: flex; flex-direction: column; gap: 4px; }
.dsh-gpc-field-label { font-size: 11.5px; color: var(--gpc-text-dim); }

/* ---------- badges / chips / banner ---------- */
.dsh-gpc-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 6px;
  border-radius: 9px;
  font-size: 11px;
  font-weight: 600;
}
.dsh-gpc-badge-error { background: color-mix(in srgb, var(--gpc-error) 16%, transparent); color: var(--gpc-error); }
.dsh-gpc-badge-warn { background: color-mix(in srgb, var(--gpc-warn) 18%, transparent); color: color-mix(in srgb, var(--gpc-warn) 75%, var(--gpc-text)); }
.dsh-gpc-badge-idle { background: color-mix(in srgb, var(--gpc-idle) 18%, transparent); color: var(--gpc-text-dim); }
.dsh-gpc-badge-info { background: color-mix(in srgb, var(--gpc-brand) 15%, transparent); color: var(--gpc-brand); }

.dsh-gpc-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  border: 1px solid var(--gpc-border);
  background: var(--gpc-surface);
  color: var(--gpc-text-dim);
  white-space: nowrap;
}
.dsh-gpc-chip-success { color: var(--gpc-success); border-color: color-mix(in srgb, var(--gpc-success) 40%, var(--gpc-border)); }
.dsh-gpc-chip-error { color: var(--gpc-error); border-color: color-mix(in srgb, var(--gpc-error) 40%, var(--gpc-border)); }
.dsh-gpc-chip-warn { color: color-mix(in srgb, var(--gpc-warn) 75%, var(--gpc-text)); border-color: color-mix(in srgb, var(--gpc-warn) 45%, var(--gpc-border)); }
.dsh-gpc-chip-info { color: var(--gpc-brand); border-color: color-mix(in srgb, var(--gpc-brand) 40%, var(--gpc-border)); }

.dsh-gpc-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  border: 1px solid;
}
.dsh-gpc-banner-error { border-color: color-mix(in srgb, var(--gpc-error) 45%, var(--gpc-border)); background: color-mix(in srgb, var(--gpc-error) 8%, var(--gpc-surface)); color: var(--gpc-error); }
.dsh-gpc-banner-warn { border-color: color-mix(in srgb, var(--gpc-warn) 45%, var(--gpc-border)); background: color-mix(in srgb, var(--gpc-warn) 10%, var(--gpc-surface)); color: color-mix(in srgb, var(--gpc-warn) 70%, var(--gpc-text)); }
.dsh-gpc-banner-text { flex: 1; }
.dsh-gpc-banner-close { background: none; border: none; color: inherit; cursor: pointer; font-size: 14px; padding: 0 2px; }

/* ---------- cards / lists ---------- */
.dsh-gpc-card {
  border: 1px solid var(--gpc-border);
  border-radius: var(--gpc-radius);
  background: var(--gpc-surface);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-gpc-card-title { font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.dsh-gpc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--gpc-border);
  border-radius: var(--gpc-radius);
  background: var(--gpc-surface);
  cursor: pointer;
}
.dsh-gpc-row:hover { background: var(--gpc-surface-2); }
.dsh-gpc-row-title { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-gpc-row-meta { display: flex; align-items: center; gap: 6px; color: var(--gpc-text-dim); font-size: 11.5px; flex-wrap: wrap; }

.dsh-gpc-section {
  border: 1px solid var(--gpc-border);
  border-radius: var(--gpc-radius);
  background: var(--gpc-surface);
  overflow: hidden;
}
.dsh-gpc-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--gpc-border);
  background: var(--gpc-surface-2);
}
.dsh-gpc-section-title { margin: 0; font-size: 12.5px; font-weight: 600; }
.dsh-gpc-section-count { color: var(--gpc-text-dim); font-size: 11.5px; }
.dsh-gpc-section-actions { margin-left: auto; display: flex; align-items: center; gap: 6px; }
.dsh-gpc-section-body { padding: 8px 14px 12px; display: flex; flex-direction: column; gap: 8px; }

/* ---------- threads ---------- */
.dsh-gpc-thread { border: 1px solid var(--gpc-border); border-radius: 8px; padding: 9px 12px; display: flex; flex-direction: column; gap: 6px; background: var(--gpc-overlay); }
.dsh-gpc-thread-resolved { opacity: 0.62; }
.dsh-gpc-thread-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-gpc-thread-pos { font-family: var(--gpc-mono); font-size: 11.5px; color: var(--gpc-brand); }
.dsh-gpc-thread-comment { white-space: pre-wrap; word-break: break-word; font-size: 12.5px; }
.dsh-gpc-thread-comment-dim { color: var(--gpc-text-dim); }
.dsh-gpc-thread-author { color: var(--gpc-text-dim); font-size: 11.5px; }

/* ---------- findings ---------- */
.dsh-gpc-finding { border: 1px solid var(--gpc-border); border-radius: 8px; padding: 9px 12px; display: flex; flex-direction: column; gap: 6px; background: var(--gpc-overlay); }
.dsh-gpc-finding-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-gpc-finding-dim { opacity: 0.55; }
.dsh-gpc-finding-inputs { display: grid; grid-template-columns: 160px 72px 1fr; gap: 6px; }
.dsh-gpc-finding-actions { display: flex; gap: 6px; flex-wrap: wrap; }

/* ---------- misc ---------- */
.dsh-gpc-empty { border: 1px dashed var(--gpc-border-strong); border-radius: var(--gpc-radius); padding: 28px 16px; text-align: center; color: var(--gpc-text-dim); display: flex; flex-direction: column; gap: 6px; align-items: center; }
.dsh-gpc-empty-title { font-weight: 600; color: var(--gpc-text); }
.dsh-gpc-empty-hint { font-size: 12px; }

.dsh-gpc-spinner-wrap { display: inline-flex; align-items: center; gap: 6px; color: var(--gpc-text-dim); font-size: 12px; }
.dsh-gpc-spinner {
  width: 12px; height: 12px; border-radius: 50%;
  border: 2px solid var(--gpc-border);
  border-top-color: var(--gpc-brand);
  animation: dsh-gpc-spin 0.8s linear infinite;
}
@keyframes dsh-gpc-spin { to { transform: rotate(360deg); } }

.dsh-gpc-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.dsh-gpc-tab {
  border: 1px solid var(--gpc-border);
  background: var(--gpc-surface);
  color: var(--gpc-text-dim);
  border-radius: 999px;
  padding: 3px 12px;
  font-size: 12px;
  cursor: pointer;
}
.dsh-gpc-tab-active { color: var(--gpc-brand); border-color: color-mix(in srgb, var(--gpc-brand) 50%, var(--gpc-border)); background: color-mix(in srgb, var(--gpc-brand) 8%, var(--gpc-surface)); }

.dsh-gpc-mono { font-family: var(--gpc-mono); font-size: 11.5px; }
.dsh-gpc-stack { display: flex; flex-direction: column; gap: 12px; }
.dsh-gpc-split { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dsh-gpc-split-fill { flex: 1; }

.dsh-gpc-dialog {
  position: fixed; inset: 0; z-index: 60;
  background: color-mix(in srgb, var(--gpc-text) 32%, transparent);
  display: flex; align-items: center; justify-content: center;
}
.dsh-gpc-dialog-card {
  background: var(--gpc-overlay);
  border: 1px solid var(--gpc-border-strong);
  border-radius: 12px;
  width: min(680px, calc(100vw - 48px));
  max-height: min(70vh, 620px);
  display: flex; flex-direction: column;
  box-shadow: 0 18px 50px rgb(0 0 0 / 0.25);
}
.dsh-gpc-dialog-head { display: flex; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--gpc-border); font-weight: 600; }
.dsh-gpc-dialog-body { padding: 12px 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }

.dsh-gpc-run { display: flex; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px dashed var(--gpc-border); }
.dsh-gpc-run:last-child { border-bottom: none; }

.dsh-gpc-ghmark { display: block; flex: none; }

.dsh-gpc-link { color: var(--gpc-brand); text-decoration: none; cursor: pointer; }
.dsh-gpc-link:hover { text-decoration: underline; }

@media (max-width: 720px) {
  .dsh-gpc-finding-inputs { grid-template-columns: 1fr 1fr; }
}
`
