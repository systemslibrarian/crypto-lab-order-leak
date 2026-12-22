import './app'
import { mountOrderLeakChallenge } from './student-challenge'

// './app' seals its table before it draws the exhibits. This code runs after that, so the page
// above the Challenge already has its final height.
const challenge = document.getElementById('challenge')
if (challenge) {
  mountOrderLeakChallenge(challenge)

  // Earlier Challenge links in the Crypto Lab catalog used the last two names.
  const openLinks = (): void => {
    if (!['#challenge', '#student-adversary', '#attack-challenge'].includes(location.hash)) return
    history.replaceState(null, '', `${location.pathname}${location.search}#challenge`)
    challenge.scrollIntoView({ block: 'start' })
  }
  openLinks()
  window.addEventListener('hashchange', openLinks)
}
