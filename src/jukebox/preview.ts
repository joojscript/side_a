import '../index.css'
import './cabinet.css'
import { cabinet } from './display'
import { loadConfig } from './config'
import { connect } from './player'

const config = loadConfig()
document.querySelector('#root')!.innerHTML = cabinet(config)
connect(config)
