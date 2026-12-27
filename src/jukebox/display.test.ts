import { describe, expect, it } from 'vitest'
import { createTranslator, supportedLocales } from '../i18n'
import { defaultConfig } from './config'
import { cabinet, hints, menu, remotePanel } from './display'

describe('localized cabinet markup', () => {
  it('renders the shell in each supported locale', () => {
    const titles = supportedLocales.map(locale => {
      const html = cabinet({ ...defaultConfig, locale })
      expect(html).not.toMatch(/\{\w+\}/)
      return html.match(/id="view-title">([^<]+)</)![1]
    })
    expect(titles).toEqual(['Select a record', 'Escolha um disco', 'Elige un disco'])
  })

  it('translates hints, menu, and the remote panel', () => {
    const { t } = createTranslator('pt-BR')
    expect(hints(false, 'library', false, 'A–Z', t)).toContain('Adicionar à fila')
    expect(menu(false, 'library', t)).toContain('Fila de reprodução')
    const pairing = { remotes: 2, urls: [{ url: 'http://x.local:1/remote', address: 'x.local', name: 'n' }] }
    expect(remotePanel({ selected: 0, remotes: 2, pairing }, t)).toContain('2 dispositivos conectado(s)')
  })
})
