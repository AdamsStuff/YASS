/**
 * Experimental: who is up next, drawn on top of YARG between songs.
 *
 * A small see-through window showing one page of the ordinary web app. It never
 * takes a click or the focus, because losing focus is what makes a game pause
 * or minimise. It is hidden rather than blank while a song is being played, so
 * that there is nothing over the game for Windows to blend in at the moment
 * latency matters.
 *
 * It can only sit over a game in a window or borderless full screen. A game in
 * exclusive full screen owns the display, and nothing can be done about that
 * from here. Nor can this tell whether YARG is in front, so it shows over
 * whatever is; the shortcut is for that.
 *
 * The page has no bridge to this process. All it has to say is whether it wants
 * to be seen, and it says so with its title (`OVERLAY_TITLE`).
 */

import { BrowserWindow, globalShortcut, screen } from 'electron'

import { OVERLAY_TITLE, type Overlay as Setting } from '@shared/types.js'

import { overlayBounds } from './overlayBounds.js'

/** Shows or hides it until next time, without opening the settings over the game. */
export const OVERLAY_SHORTCUT = 'CommandOrControl+Shift+Y'

type Corner = Exclude<Setting, 'off'>

export class Overlay {
  #window: BrowserWindow | null = null
  /** What the window was made for, to tell a real change from a repeat. */
  #showing: { corner: Corner; origin: string } | null = null
  #wanted = false
  #dismissed = false

  /** Safe to call as often as anything changes. `origin` is null while the server is down. */
  sync(setting: Setting, origin: string | null): void {
    if (setting === 'off' || origin === null) {
      this.close()
      return
    }
    if (this.#showing?.corner === setting && this.#showing.origin === origin) return

    this.close()
    this.#showing = { corner: setting, origin }
    this.#open(setting, origin)
  }

  close(): void {
    if (!this.#showing) return
    this.#showing = null
    this.#wanted = false
    this.#dismissed = false
    globalShortcut.unregister(OVERLAY_SHORTCUT)
    screen.off('display-metrics-changed', this.#place)
    this.#window?.destroy()
    this.#window = null
  }

  #open(corner: Corner, origin: string): void {
    const window = new BrowserWindow({
      ...overlayBounds(screen.getPrimaryDisplay().bounds, corner),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // It has to notice the song ending while it is hidden.
        backgroundThrottling: false,
      },
    })
    this.#window = window

    // Above full-screen windows too, which plain "always on top" is not.
    window.setAlwaysOnTop(true, 'screen-saver')
    window.setIgnoreMouseEvents(true)
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())

    window.on('page-title-updated', (_event, title) => {
      this.#wanted = title === OVERLAY_TITLE.shown
      this.#update()
    })
    // Without a page there is nothing to ask to be hidden.
    window.webContents.on('render-process-gone', () => this.close())

    screen.on('display-metrics-changed', this.#place)
    // Another program may own the keys already. The settings still work then.
    const registered = globalShortcut.register(OVERLAY_SHORTCUT, () => {
      this.#dismissed = !this.#dismissed
      this.#update()
    })
    if (!registered) console.warn(`[yass] ${OVERLAY_SHORTCUT} is taken by another program`)

    window.loadURL(`${origin}/#overlay-${corner}`).catch((error: unknown) => {
      // Closing it mid-load lands here too, and is not a failure.
      if (this.#window !== window) return
      console.error('[yass] overlay:', error)
      this.close()
    })
  }

  #update(): void {
    // Inactive, because `show` would take the keyboard away from the game.
    if (this.#wanted && !this.#dismissed) this.#window?.showInactive()
    else this.#window?.hide()
  }

  #place = (): void => {
    if (!this.#showing) return
    this.#window?.setBounds(
      overlayBounds(screen.getPrimaryDisplay().bounds, this.#showing.corner),
    )
  }
}
