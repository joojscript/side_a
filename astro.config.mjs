import { defineConfig } from 'astro/config'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: process.env.FIGMA_PUBLIC_URL || '/',
  vite: { plugins: [tailwindcss()] },
})
