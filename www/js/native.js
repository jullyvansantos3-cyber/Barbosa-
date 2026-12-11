// native.js — Acesso aos plugins nativos do Capacitor sem bundler.
// Retorna null no navegador comum (os chamadores têm alternativas: window.open, relay etc.).

export function isNative() {
  try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
  catch { return false; }
}

const cache = {};
export function nativePlugin(name) {
  if (!isNative()) return null;
  if (cache[name]) return cache[name];
  const C = window.Capacitor;
  // registerPlugin é a API suportada; Capacitor.Plugins é o caminho legado (usado como reserva).
  let p = null;
  try { p = C.registerPlugin ? C.registerPlugin(name) : null; } catch { /* já registrado */ }
  cache[name] = p || (C.Plugins && C.Plugins[name]) || null;
  return cache[name];
}
