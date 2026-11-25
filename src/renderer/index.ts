import { Renderer } from './Renderer.js';

const app = document.getElementById('app');
if (!app) {
  throw new Error('renderer: #app container not found in index.html');
}

const renderer = new Renderer(app);
void renderer.init();
