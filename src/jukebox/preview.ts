import '../index.css'
import './cabinet.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { createRoot } from 'react-dom/client'
import React from 'react'
import { catalogQueryClient } from '../music/catalog'
import { cabinet } from './display'
import { loadConfig } from './config'
import { connect } from './player'

const config = loadConfig()
document.querySelector('#root')!.innerHTML = cabinet(config)
connect(config)

if (import.meta.env.DEV) {
  const devtoolsRoot = document.createElement('div')
  devtoolsRoot.id = 'react-query-devtools'
  document.body.append(devtoolsRoot)
  createRoot(devtoolsRoot).render(
    React.createElement(
      QueryClientProvider,
      { client: catalogQueryClient },
      React.createElement(ReactQueryDevtools, { initialIsOpen: true, buttonPosition: 'bottom-right' }),
    ),
  )
}
