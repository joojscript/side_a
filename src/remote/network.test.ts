import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it } from 'vitest'
import { lanAddresses } from './network'

const entry = (address: string, internal = false, family: 'IPv4' | 'IPv6' = 'IPv4') => ({ address, internal, family }) as NetworkInterfaceInfo

describe('lanAddresses', () => {
  it('keeps real IPv4 interfaces and drops loopback, link-local, IPv6 and tunnels', () => {
    const found = lanAddresses({
      lo0: [entry('127.0.0.1', true)],
      en0: [entry('fe80::1', false, 'IPv6'), entry('192.168.1.23'), entry('169.254.10.2')],
      utun3: [entry('10.8.0.2')],
      awdl0: [entry('192.168.77.1')],
      bridge100: [entry('192.168.64.1')],
    })
    expect(found).toEqual([{ address: '192.168.1.23', name: 'en0' }])
  })

  it('puts Wi-Fi/Ethernet private addresses before everything else', () => {
    const found = lanAddresses({
      vpn0: [entry('100.64.0.4')],
      en5: [entry('10.0.0.9')],
      en0: [entry('192.168.0.5')],
    })
    expect(found.map(item => item.address)).toEqual(['10.0.0.9', '192.168.0.5', '100.64.0.4'])
  })

  it('returns nothing when offline', () => {
    expect(lanAddresses({ lo0: [entry('127.0.0.1', true)] })).toEqual([])
  })
})
