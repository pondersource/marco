import Application from './app';
import env from './config/environment';
import { connectAtomicStore } from './utils/atomic-session';
import './styles/app.css';

export async function view({ root, store }) {
  await connectAtomicStore(store);
  root.id = 'root';
  const portal = document.createElement('div');
  portal.id = 'modal-portal';
  const mount = document.createElement('div');
  root.append(portal, mount);
  if (store.ui?.openExternal) {
    root.addEventListener('click', (event) => {
      const anchor = event.target.closest?.('a[href]');
      const href = anchor?.getAttribute('href');
      if (!href || !/^https?:\/\//iu.test(href)) return;
      event.preventDefault();
      void store.ui.openExternal(href).catch(() => undefined);
    });
  }
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      observer.disconnect();
      if (error) reject(error);
      else resolve();
    };
    const observer = new MutationObserver(() => {
      if (mount.querySelector('.app-header')) finish();
    });
    const timeout = setTimeout(
      () => finish(new Error('Marco did not mount')),
      10000
    );
    observer.observe(mount, { childList: true, subtree: true });
    const app = Application.create({ ...env.APP, rootElement: mount });
    app.boot().catch(finish);
  });
}
