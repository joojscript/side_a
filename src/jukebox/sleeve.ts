// Generated record sleeves, used wherever a song has no artwork of its own.
export const art = (song: { art: number }) => {
  const palette = [['#4e2d19', '#da9a54'], ['#203e50', '#7db5c3'], ['#4d251e', '#db8255'], ['#404927', '#bac27b'], ['#4b2a47', '#d28eb3'], ['#204847', '#77c1a9'], ['#47352a', '#dab27c'], ['#4e241f', '#cb7159']]
  const [dark, light] = palette[song.art]
  return `<svg class="sleeve" aria-hidden="true" viewBox="0 0 48 48"><rect width="48" height="48" fill="${dark}"/><path d="M1 38 39 0h9v10L10 48H0z" fill="${light}" opacity=".23"/><path d="M0 5h48M0 42h48M4 0v48m40-48v48" stroke="${light}" opacity=".45"/><g transform="translate(${song.art % 2 ? 27 : 22} 24)"><circle r="14" fill="#141519"/><circle r="11" fill="none" stroke="${light}" opacity=".35"/><circle r="8" fill="none" stroke="${light}" opacity=".28"/><circle r="5" fill="${light}"/><circle r="1.3" fill="#161616"/></g><path d="M7 8h13M7 10h8m20 28h6" stroke="${light}"/></svg>`
}
