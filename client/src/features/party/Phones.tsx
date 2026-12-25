/** Getting people onto their own phones: the codes to scan, and the panel that offers them. */

import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

import type { QueueState, Wifi } from '@shared/types'
import { useWifi } from '../../lib/queueStore'
import { wifiCode } from './partyView'

// The library's own default keeps only the low byte of each character, which
// would send phones looking for a network with a different name.
qrcode.stringToBytes = (text) => [...new TextEncoder().encode(text)]

/** Dark on light, because some phones can't read the reverse. Drawn here so it works offline. */
function Qr({ value, label }: { value: string; label: string }) {
  const { path, span } = useMemo(() => {
    const code = qrcode(0, 'L')
    code.addData(value)
    code.make()

    const count = code.getModuleCount()
    const parts: string[] = []
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        // Four empty modules all round is what the standard asks for.
        if (code.isDark(row, col)) parts.push(`M${col + 4} ${row + 4}h1v1h-1z`)
      }
    }
    return { path: parts.join(''), span: count + 8 }
  }, [value])

  return (
    <svg viewBox={`0 0 ${span} ${span}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={`M0 0h${span}v${span}H0z`} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/**
 * The way in, for a phone's camera. Two codes when the host has given the Wi-Fi,
 * because the second goes nowhere from outside the network and a code can only
 * do one of the two.
 */
export function PhoneCodes({
  guestUrl,
  wifi,
  showPassword = false,
}: {
  guestUrl: string
  wifi: Wifi | null
  /** For phones that can't scan. Not on a TV, where the whole room is reading. */
  showPassword?: boolean
}) {
  return (
    <div className={wifi ? 'codes codes-two' : 'codes'}>
      {wifi ? (
        <div>
          <Qr value={wifiCode(wifi)} label={`QR code for the Wi-Fi ${wifi.name}`} />
          <div>
            <strong>1. Join the Wi-Fi</strong>
            <p className="soft" dir="auto">
              {wifi.name}
            </p>
            {showPassword && wifi.password !== '' ? (
              <p className="soft">Password: {wifi.password}</p>
            ) : null}
          </div>
        </div>
      ) : null}
      <div>
        <Qr value={guestUrl} label={`QR code for ${guestUrl}`} />
        <div>
          <strong>{wifi ? '2. Open the party' : 'Scan to join in'}</strong>
          <p className="soft">{guestUrl.replace(/^https?:\/\//, '')}</p>
        </div>
      </div>
    </div>
  )
}

/** Beside the list on a screen everyone shares, so that nobody has to queue for it. */
export function UsePhone({ queue, guestUrl }: { queue: QueueState; guestUrl: string }) {
  const wifi = useWifi(queue)
  return (
    <aside className="phones">
      <h2>Do this on your phone</h2>
      <p className="soft">
        {/* A secure address is the host's own tunnel, which works from anywhere. */}
        {wifi || guestUrl.startsWith('https:')
          ? 'No need to wait for this screen.'
          : 'No need to wait for this screen. Join the same Wi-Fi first, then scan this.'}
      </p>
      <PhoneCodes guestUrl={guestUrl} wifi={wifi} showPassword />
    </aside>
  )
}
