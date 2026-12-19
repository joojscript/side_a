import '../index.css'
import './cabinet.css'
import { cabinet } from './display'
import { connect } from './player'

document.querySelector('#root')!.innerHTML = cabinet()
connect()
