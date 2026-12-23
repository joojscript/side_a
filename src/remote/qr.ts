import { encode } from 'uqr'

/**
 * Renders `text` as an inline SVG QR code: dark modules on a light plate, with
 * the four-module quiet zone scanners need. Colours come from CSS so the code
 * stays on-theme, but the contrast is always dark-on-light.
 */
export function qrSvg(text: string, label = 'QR code'): string {
  const { data, size } = encode(text, { ecc: 'M' })
  const quiet = 4
  const total = size + quiet * 2
  let path = ''
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!data[y][x]) continue
      let length = 1
      while (x + length < size && data[y][x + length]) length += 1
      path += `M${x + quiet} ${y + quiet}h${length}v1h-${length}z`
      x += length - 1
    }
  }
  return `<svg class="qr-code" role="img" aria-label="${label}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="var(--qr-light, #f7e5bc)"/><path d="${path}" fill="var(--qr-dark, #141812)"/></svg>`
}
