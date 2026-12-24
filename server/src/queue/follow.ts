/**
 * Moves the queue along with the game.
 *
 * The only place the two meet: the watcher says what YARG is doing, and
 * `PartyQueue` decides what that means for the people waiting.
 */

import type { NowPlaying } from '@shared/types.js'
import type { NowPlayingWatcher } from '../core/nowPlaying.js'
import type { PartyQueue } from './queue.js'

/** Call after `watcher.start()`. Returns an unsubscribe function. */
export function followGame(queue: PartyQueue, watcher: NowPlayingWatcher): () => void {
  let stopped = false

  const follow = ({ playing, song }: NowPlaying) => {
    if (stopped) return
    if (playing && song) queue.songStarted({ hash: song.hash, id: song.libraryId })
    else queue.songEnded()
  }

  const unsubscribe = watcher.subscribe(follow)

  // The saved queue may still say a song is being played from before this app
  // closed. If it ended in the meantime the watcher sees no change to report,
  // and before its first read "nothing is playing" only means it hasn't looked.
  void watcher.firstRead.then(() => follow(watcher.current))

  return () => {
    stopped = true
    unsubscribe()
  }
}
