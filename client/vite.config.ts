import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

const rawApiBase = process.env.VITE_API_BASE_URL ?? ''
const backendOrigin = /^https?:\/\//i.test(rawApiBase)
  ? new URL(rawApiBase).origin
  : 'http://127.0.0.1:7000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    proxy: {
      '/api': backendOrigin,
      '/uploads': backendOrigin,
    },
  },
})
