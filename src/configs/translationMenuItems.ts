import type { Lang, Localized } from '@/types'

/**
 * lang: the language of the text: the menu groups the translations by it;
 * short: the abbreviation of the translation, first in the reference of a verse: "(СП, Бытие 1:3)";
 * rights: set when the text may not be used freely: what is wrong and what to do (the menu shows a warning);
 * notice: what the license of a free text asks to show (the menu shows it in the tooltip);
 * remote: read online, a chapter at a time (licensed on the YouVersion Platform), never held whole: see src/db/remote.ts.
 * Where the texts come from: README, "Тексти Біблії".
 */
export const translationMenuItems: {
  value: string
  /** the language of the text (not of the interface) */
  lang: Lang
  text: Localized
  short: string
  json: string
  rights?: Localized
  notice?: Localized
  remote?: boolean
}[] = [
  {
    value: 'ohienko',
    lang: 'ua',
    text: {
      ua: 'Переклад І. Огієнка',
      ru: 'Перевод И. Огиенко',
      en: 'Translated by I. Ohienko'
    },
    short: 'Огієнко',
    json: 'bible-ohienko.json',
    rights: {
      ua: 'Переклад під авторським правом (І. Огієнко помер 1972 р., охорона триває приблизно до 2042 р.). Перед широким показом застосунку попросіть дозволу в правовласника (ймовірно, Українського біблійного товариства) або приберіть цей переклад.',
      ru: 'Перевод под авторским правом (И. Огиенко умер в 1972 г., охрана длится примерно до 2042 г.). Перед широким показом приложения попросите разрешения у правообладателя (вероятно, Украинского библейского общества) или уберите этот перевод.',
      en: 'The translation is under copyright (I. Ohienko died in 1972, the protection lasts until about 2042). Before showing the app widely, ask the rights holder (probably the Ukrainian Bible Society) for permission or remove this translation.'
    }
  },
  {
    // the old name of the value stays: it is kept in the profiles of the users who chose it
    value: 'homenko',
    lang: 'ua',
    text: {
      ua: 'Біблія в перекладі П. Куліша та І. Пулюя (1905)',
      ru: 'Библия в переводе П. Кулиша и И. Пулюя (1905)',
      en: 'Ukrainian Bible translated by P. Kulish and I. Puluj (1905)'
    },
    short: 'Куліш',
    json: 'bible-kulish.json'
  },
  {
    value: 'npu',
    lang: 'ua',
    text: {
      ua: 'Новий Переклад Українською (Новий Завіт і Псалми)',
      ru: 'Новый перевод на украинский (Новый Завет и Псалмы)',
      en: 'New Ukrainian Translation (New Testament and Psalms)'
    },
    short: 'НПУ',
    json: 'bible-npu.json',
    // CC BY-SA 4.0: the notice of the rights holder goes with the text
    notice: {
      ua: 'Новий Завіт і Книга Псалмів, Бібліка® Відкрита Новий Переклад Українською™ © 2022 Biblica, Inc. Ліцензія CC BY-SA 4.0. Оригінал безкоштовно доступний на www.biblica.com і open.bible.',
      ru: 'Новый Завет и Книга Псалмов, Бібліка® Відкрита Новий Переклад Українською™ © 2022 Biblica, Inc. Лицензия CC BY-SA 4.0. Оригинал бесплатно доступен на www.biblica.com и open.bible.',
      en: 'New Testament and Psalms, Biblica® Open New Ukrainian Translation™ © 2022 Biblica, Inc. License CC BY-SA 4.0. The original work is available for free at www.biblica.com and open.bible.'
    }
  },
  {
    value: 'synodal',
    lang: 'ru',
    text: {
      ua: 'Синодальний переклад (ru)',
      ru: 'Синодальный перевод (ru)',
      en: 'Synodal translation (ru)'
    },
    short: 'СП',
    json: 'bible-synodal.json'
  },
  {
    // licensed on the YouVersion Platform (Biblica): read online, a chapter at a time
    value: 'nrt',
    lang: 'ru',
    text: {
      ua: 'Новий російський переклад (ru, онлайн)',
      ru: 'Новый русский перевод (ru, онлайн)',
      en: 'New Russian Translation (ru, online)'
    },
    short: 'НРП',
    json: '',
    remote: true,
    notice: {
      ua: 'Святая Библия, Новый русский перевод™ НРП™. © Biblica, Inc., 2006, 2010, 2012, 2014, 2023. Используется с разрешения. Все права защищены по всему миру. Текст приходит онлайн с YouVersion Platform.',
      ru: 'Святая Библия, Новый русский перевод™ НРП™. © Biblica, Inc., 2006, 2010, 2012, 2014, 2023. Используется с разрешения. Все права защищены по всему миру. Текст приходит онлайн с YouVersion Platform.',
      en: 'The Holy Bible, New Russian Translation™ NRT™. Copyright © 2006, 2010, 2012, 2014, 2023 by Biblica, Inc. Used with permission. All rights reserved worldwide. Read online from the YouVersion Platform.'
    }
  },
  {
    value: 'asv',
    lang: 'en',
    text: {
      ua: 'Американська стандартна версія',
      ru: 'Американская стандартная версия',
      en: 'American Standard Version'
    },
    short: 'ASV',
    json: 'bible-asv.json'
  },
  {
    value: 'kjv',
    lang: 'en',
    text: {
      ua: 'Біблія короля Якова: Чисте Кембриджське видання',
      ru: 'Библия короля Якова: Чистое Кембриджское издание',
      en: 'King James Bible: Pure Cambridge Edition'
    },
    short: 'KJV',
    json: 'bible-kjv.json'
  },
  {
    value: 'web',
    lang: 'en',
    text: {
      ua: 'Всесвітня англійська Біблія',
      ru: 'Всемирная английская Библия',
      en: 'World English Bible'
    },
    short: 'WEB',
    json: 'bible-web.json'
  }
]
