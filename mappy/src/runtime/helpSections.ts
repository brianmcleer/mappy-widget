import type { HelpSection } from './components/HelpPopup'

/** Flags the widget computes from config and live status. One per feature that has help text.
 *  Computed in widget.tsx from the same checks the menu and chat use, so the guide never
 *  describes a control Mappy is not showing. */
export interface HelpFeatures {
  /** He floats over the app (displayMode not inline), so he sits in a corner. */
  floating: boolean
  /** People can drag him (floating and draggable not turned off). */
  draggable: boolean
  /** He searches map layers for features (featureSearch not turned off). */
  featureSearch: boolean
  /** "Did you know?" tips are allowed (tipsEnabled not turned off). */
  tips: boolean
  /** Read answers aloud shows in his menu. */
  readAloud: boolean
  /** The browser can listen, so the microphone button shows. */
  voice: boolean
  /** The page can save files, so Save chat shows. */
  saveChat: boolean
}

type T = (id: string, values?: Record<string, string>) => string

export function buildHelpSections (t: T, f: HelpFeatures): HelpSection[] {
  const when = (on: boolean, ...ids: string[]): string[] => (on ? ids.map((id: string) => t(id)) : [])

  return [
    {
      key: 'start',
      icon: 'play',
      title: t('helpStartTitle'),
      ordered: true,
      body: [t(f.floating ? 'helpStart1Floating' : 'helpStart1Inline'), t('helpStart2'), t('helpStart3')]
    },
    {
      key: 'ask',
      icon: 'speech-bubble',
      title: t('helpAskTitle'),
      intro: t('helpAskIntro'),
      body: [
        t('helpAskTools'),
        t('helpAskLayers'),
        ...when(f.featureSearch, 'helpAskFind', 'helpAskCount'),
        t('helpAskPlaces'),
        t('helpAskChips'),
        ...when(f.voice, 'helpAskVoice')
      ]
    },
    {
      key: 'chat',
      icon: 'list',
      title: t('helpChatTitle'),
      intro: t('helpChatIntro'),
      body: [
        t('helpChatExplore'),
        t('helpChatUndo'),
        t('helpChatNew'),
        ...when(f.saveChat, 'helpChatSave'),
        t('helpChatButtons')
      ]
    },
    {
      key: 'menu',
      icon: 'ellipsis',
      title: t('helpMenuTitle'),
      intro: t('helpMenuIntro'),
      body: [
        t('helpMenuChat'),
        t('helpMenuAnimate'),
        t('helpMenuTip'),
        ...when(f.floating, 'helpMenuMove', 'helpMenuReset'),
        t('helpMenuPause'),
        ...when(f.readAloud, 'helpMenuReadAloud'),
        ...when(f.tips, 'helpMenuTips'),
        t('helpMenuHide')
      ]
    },
    ...(f.draggable
      ? [{ key: 'move', icon: 'move', title: t('helpMoveTitle'), body: [t('helpMove1'), t('helpMove2'), t('helpMove3')] }]
      : []),
    {
      key: 'trouble',
      icon: 'exclamation-mark-triangle',
      title: t('helpTroubleTitle'),
      body: [
        t('helpTroubleUnknown'),
        ...when(f.featureSearch, 'helpTroubleNotFound'),
        t('helpTroubleGone'),
        ...when(f.readAloud, 'helpTroubleLoud'),
        t('helpTroubleContact')
      ]
    },
    {
      key: 'tips',
      icon: 'lightbulb',
      title: t('helpTipsTitle'),
      body: [t('helpTips1'), t('helpTips2'), t('helpTips3')]
    }
  ]
}
