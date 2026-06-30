import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// 对战模式子项目。dev 默认跑在 5173，room-server 跑在 18080。
// 部署时 build 产物放到主站 /battle/ 子路径，通过 nginx 同域分发。
export default defineConfig(function (_a) {
    var mode = _a.mode;
    return ({
        plugins: [react()],
        base: mode === 'production' ? '/battle/' : '/',
        server: {
            proxy: {
                '/ws': { target: 'ws://localhost:18080', ws: true, changeOrigin: true },
                '/rooms': { target: 'http://localhost:18080', changeOrigin: true },
                '/healthz': { target: 'http://localhost:18080', changeOrigin: true },
                '/api': { target: 'http://localhost:18080', changeOrigin: true },
            },
        },
    });
});
