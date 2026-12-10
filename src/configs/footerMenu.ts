import type { Page } from '@/types'

export interface FooterMenuItem {
  icon: string
  value: Page
  component: string
  /** footer item that stays highlighted while this page is open */
  menu: Page
  /** the name of the footer item, when it is not the name of the page (a key of the texts of the pages) */
  label?: string
  /** shown to the servants only */
  servants?: boolean
}

/** «Моє»: the pages of the user's own notes, keywords and topics, popping up above its button */
export const minePages: Page[] = ['notes', 'keywords', 'topics']

/** «Служіння»: the pages of the servants, popping up above its button (each shown by the rights) */
export const servicePages: Page[] = ['calendar', 'messages', 'posts', 'admin']

export const footerMenu: FooterMenuItem[] = [
  { icon: '$bible', value: 'bible', component: 'Home', menu: 'bible' },
  // the posts of the channel: the first page of a signed in user
  { icon: '$news', value: 'news', component: 'News', menu: 'news' },
  // «Моє»: a click shows its three pages above it (see AppFooter); it stays lit on each of them
  { icon: '$mine', value: 'notes', component: 'Notes', menu: 'notes', label: 'mine' },
  { icon: '', value: 'keywords', component: 'Keywords', menu: 'notes' },
  { icon: '', value: 'topics', component: 'Topics', menu: 'notes' },
  { icon: '', value: 'topic', component: 'Topic', menu: 'notes' },
  { icon: '$search', value: 'search', component: 'Search', menu: 'search' },
  // «Служіння», the servants: a click shows its pages above it; it stays lit on each of them
  {
    icon: '$service',
    value: 'calendar',
    component: 'Calendar',
    menu: 'calendar',
    label: 'service',
    servants: true
  },
  { icon: '', value: 'messages', component: 'Messages', menu: 'calendar' },
  { icon: '', value: 'posts', component: 'Posts', menu: 'calendar' },
  // the administrators (and the leaders of ministries): from the header too
  { icon: '', value: 'admin', component: 'Admin', menu: 'calendar' }
]
