// Vercel Express entry point. The build script compiles TypeScript into dist/.
import express from 'express';
import api from './dist/production.js';

const app = express();
app.use(api);
export default app;
