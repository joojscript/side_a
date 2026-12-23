import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

export type LanAddress = { address: string; name: string }

// Interfaces that exist on a Mac but never lead to a phone on the same Wi-Fi:
// tunnels, AirDrop/AWDL, VM and container bridges.
const virtualName = /^(utun|awdl|llw|ap\d|bridge|vmnet|vboxnet|docker|veth|br-|gif|stf|anpi|lo)/i

const isPrivate = (address: string) => {
  const [a, b] = address.split('.').map(Number)
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

/** IPv4 addresses a phone on the same network could reach, best guess first. */
export function lanAddresses(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined> = networkInterfaces(),
): LanAddress[] {
  const found: LanAddress[] = []
  for (const [name, entries] of Object.entries(interfaces)) {
    if (virtualName.test(name)) continue
    for (const entry of entries ?? []) {
      // Node reports the family as a string (18+) or, on older runtimes, a number.
      const ipv4 = entry.family === 'IPv4' || (entry.family as unknown) === 4
      if (!ipv4 || entry.internal || entry.address.startsWith('169.254.')) continue
      found.push({ address: entry.address, name })
    }
  }
  const rank = ({ address, name }: LanAddress) => (isPrivate(address) ? 0 : 2) + (/^(en|eth|wlan|wl)/i.test(name) ? 0 : 1)
  return found.sort((a, b) => rank(a) - rank(b))
}
