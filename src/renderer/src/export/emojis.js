// The emoji shortcodes the export turns into emoji (:smile:), from GitHub's list.

import emojis from './emojis.json'

/** The emoji whose shortcode is `text`, or undefined. */
export const validEmoji = (text) => emojis.find((emoji) => emoji.aliases.includes(text))
