import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ mode }) => {
    const isDev = mode === 'development';
    return {
      name: isDev ? 'Pokemon Card Scanner (DEV)' : 'Pokemon Card Scanner',
      short_name: isDev ? 'Card Scanner DEV' : 'Pokemon Card Scanner',
      description:
        'Identify Pokemon TCG cards on any webpage by click or drag.',
      permissions: [
        'activeTab',
        'scripting',
        'sidePanel',
        'contextMenus',
        'storage',
      ],
      host_permissions: [
        '<all_urls>',
        'https://binderpage.com/*',
        'https://r2.binderpage.com/*',
        ...(isDev ? ['http://localhost:6565/*'] : []),
      ],
      action: {
        default_title: isDev
          ? 'Pokemon Card Scanner (DEV)'
          : 'Pokemon Card Scanner',
        default_icon: {
          16: 'icon/16.png',
          48: 'icon/48.png',
          128: 'icon/128.png',
        },
      },
      side_panel: {
        default_path: 'sidepanel.html',
      },
      icons: {
        16: 'icon/16.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
      commands: {
        'scan-card': {
          suggested_key: {
            default: 'Alt+Shift+A',
            mac: 'Alt+Shift+A',
          },
          description: 'Select and identify a Pokémon card on the current page',
        },
      },
    };
  },
});
