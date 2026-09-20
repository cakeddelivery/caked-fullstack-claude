import { loadIdentity, shellFor, type AppContext } from './session.js';
import { credentials, onSessionExpired, post } from './ui/api.js';
import { button, card } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { mountAdminShell } from './shell/admin.js';
import { mountDriverShell } from './shell/driver.js';
import { renderLogin } from './views/login.js';
import { renderRegister } from './views/register.js';

const root = document.getElementById('app');
if (!root) throw new Error('App container missing');

let teardown: (() => void) | null = null;

function reset(): void {
  teardown?.();
  teardown = null;
}

function showLogin(notice?: string): void {
  reset();
  credentials.clear();
  window.history.replaceState(null, '', window.location.pathname);
  renderLogin(root!, { ...(notice ? { notice } : {}), onLoggedIn: enter, onRegister: showRegister });
}

function showRegister(): void {
  reset();
  window.location.hash = '/daftar';
  renderRegister(root!, { onBack: () => showLogin() });
}

async function logout(): Promise<void> {
  try { await post('auth/logout', {}); } catch { /* the session may already be gone; local sign-out still applies */ }
  showLogin('Anda berhasil keluar. Sesi telah dicabut.');
}

async function enter(): Promise<void> {
  reset();
  const identity = await loadIdentity();
  const app: AppContext = { identity, logout, reloadIdentity: async () => { app.identity = await loadIdentity(); } };
  const kind = shellFor(identity);
  if (kind === 'none') {
    mount(root!, h('main', { class: 'ce-auth', id: 'main' }, h('section', { class: 'ce-auth-card' }, h('div', { class: 'ce-auth-body' },
      card('Akun belum memiliki akses portal', h('p', { class: 'ce-muted' }, 'Akun ini belum memiliki peran driver atau admin. Hubungi admin Cak Ed. Pelanggan cukup memakai link invoice dari driver.')),
      button('Keluar', { onClick: () => { void logout(); } })))));
    return;
  }
  window.location.hash = kind === 'driver' ? '/beranda' : '/dashboard';
  teardown = kind === 'driver' ? mountDriverShell(root!, app) : mountAdminShell(root!, app);
}

onSessionExpired(() => showLogin('Sesi berakhir. Masuk kembali untuk melanjutkan.'));

if (window.location.hash.startsWith('#/daftar')) renderRegister(root, { onBack: () => showLogin() });
else showLogin();
