import type { Page } from '@/types'

export interface FooterMenuItem {
  icon: string
  value: Page
  component: string
  /** footer item that stays highlighted while this page is open */
  menu: Page
  /** the name of the footer item, when it is not the name of the page (a key of the texts of the pages) */
  label?: string
}

/** «Моє»: the pages of the user's own notes, keywords and topics, popping up above its button */
export const minePages: Page[] = ['notes', 'keywords', 'topics']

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
  // opened from the header, administrators only
  { icon: '', value: 'admin', component: 'Admin', menu: 'admin' },
  // opened from the header, ministers only
  { icon: '', value: 'messages', component: 'Messages', menu: 'messages' },
  // ministers: the first page they see
  { icon: '', value: 'calendar', component: 'Calendar', menu: 'calendar' },
  // the posts of the channel: from the menu of the avatar
  { icon: '', value: 'posts', component: 'Posts', menu: 'posts' }
]
