import { describe, expect, it } from 'vitest'

import { newGroup } from './groups'
import { d1Groups } from './groupsStore'
import { sqliteD1 } from './sqliteD1'

const tables = () => sqliteD1(['0016_user_store.sql', '0018_home_groups.sql'])

const asking = (uid: string, groupId: string, at = 1) => ({
  uid,
  groupId,
  name: `Ім'я ${uid}`,
  birthday: '1950-03-08',
  phone: '+380501112233',
  about: 'Потрібна допомога',
  consentAt: at,
  createdAt: at
})

describe('the home groups in D1', () => {
  it('the groups of the users store go into the tables, with their members and the servants who chose them', async () => {
    const db = sqliteD1(['0016_user_store.sql'])
    const put = (key: string, value: unknown) =>
      db.prepare('INSERT INTO user_store (key, value) VALUES (?1, ?2)').bind(key, JSON.stringify(value)).run()
    await put('settings:homeGroups', [
      {
        id: 'g-1',
        name: 'Салтівка',
        leaderUid: 'leader',
        address: 'вул. Сонячна, 1',
        lat: 50,
        lng: 36.3,
        weekday: 3,
        time: '18:30',
        description: 'Усі разом',
        members: [{ id: 'm1', name: 'Ганна', birthday: '1950-03-08', note: 'Переселенка' }],
        meetingNote: 'Принести Біблії'
      },
      {
        id: 'g-2',
        name: '',
        leaderUid: '',
        leaderName: 'Петро',
        address: '',
        weekday: null,
        time: '',
        description: '',
        members: [],
        meetingNote: ''
      }
    ])
    await put('user:musician', { uid: 'musician', name: 'Музикант', homeGroupId: 'g-1' })
    await put('user:gone', { uid: 'gone', name: 'Хтось', homeGroupId: 'g-removed' })
    await put('user:reader', { uid: 'reader', name: 'Читач' })
    db.migrate('0018_home_groups.sql')

    const groups = await d1Groups(db).all()
    expect(groups).toEqual([
      {
        id: 'g-1',
        name: 'Салтівка',
        leaderUid: 'leader',
        area: '',
        address: 'вул. Сонячна, 1',
        lat: 50,
        lng: 36.3,
        weekday: 3,
        time: '18:30',
        description: 'Усі разом',
        members: [
          { id: 'm1', name: 'Ганна', birthday: '1950-03-08', note: 'Переселенка' },
          {
            id: 'u-musician',
            name: 'Музикант',
            birthday: null,
            note: '',
            uid: 'musician',
            phone: null,
            about: ''
          }
        ],
        meetingNote: 'Принести Біблії'
      },
      expect.objectContaining({ id: 'g-2', leaderUid: '', leaderName: 'Петро', weekday: null, members: [] })
    ])
  })

  it('a request accepted: the user moves, the notes of the leader before stay behind', async () => {
    const store = d1Groups(tables(), () => 5)
    await store.put({ ...newGroup({ leaderUid: 'leader-a' }), id: 'a' })
    await store.put({ ...newGroup({ leaderUid: 'leader-b' }), id: 'b' })

    await store.request(asking('ann', 'a'))
    expect(await store.waitingFor('leader-a')).toBe(1)
    expect(await store.waitingFor('leader-b')).toBe(0)
    await store.accept('ann', 10)
    expect(await store.memberOf('ann')).toBe('a')
    expect(await store.requestOf('ann')).toBeNull()

    // the leader writes a note about her; she asks to move: she stays where she is until it is accepted
    const [a] = await store.all()
    await store.setMembers(
      'a',
      a!.members.map((member) => ({ ...member, note: 'Не ходить далеко' }))
    )
    expect((await store.all())[0]!.members[0]).toMatchObject({
      uid: 'ann',
      name: "Ім'я ann",
      birthday: '1950-03-08',
      phone: '+380501112233',
      about: 'Потрібна допомога',
      note: 'Не ходить далеко'
    })
    await store.request(asking('ann', 'b', 20))
    expect(await store.memberOf('ann')).toBe('a')
    await store.accept('ann', 30)
    expect(await store.memberOf('ann')).toBe('b')
    const after = await store.all()
    expect(after.find((group) => group.id === 'a')!.members).toEqual([])
    expect(after.find((group) => group.id === 'b')!.members).toEqual([
      expect.objectContaining({ uid: 'ann', note: '' })
    ])

    // leaving takes her data away; a declined request too
    await store.leave('ann')
    expect(await store.memberOf('ann')).toBeNull()
    await store.request(asking('bob', 'b'))
    await store.dropRequest('bob')
    expect(await store.requests()).toEqual([])
  })

  it('the leader keeps the list: the typed ones change and go; who joined stays as they gave themselves', async () => {
    const store = d1Groups(tables())
    await store.put({ ...newGroup({ leaderUid: 'leader' }), id: 'g' })
    await store.request(asking('ann', 'g'))
    await store.accept('ann', 1)
    await store.setMembers('g', [{ id: 'm1', name: 'Петро', birthday: '--12-01', note: '' }])
    // the list held open before Ann joined does not take her away
    let [group] = await store.all()
    expect(group!.members.map((member) => member.id)).toEqual(['m1', 'u-ann'])

    // the leader does not rename her or change her birthday; the note is theirs
    await store.setMembers('g', [
      { id: 'm1', name: 'Петро Іванович', birthday: null, note: 'Новий' },
      { id: 'u-ann', name: 'Інша', birthday: '2000-01-01', note: 'Співає' }
    ])
    ;[group] = await store.all()
    expect(group!.members).toEqual([
      { id: 'm1', name: 'Петро Іванович', birthday: null, note: 'Новий' },
      expect.objectContaining({ id: 'u-ann', name: "Ім'я ann", birthday: '1950-03-08', note: 'Співає' })
    ])
    await store.setMembers('g', [])
    await store.removeMember('g', 'u-ann')
    expect((await store.all())[0]!.members).toEqual([])

    // a group removed: its requests go with it
    await store.request(asking('bob', 'g'))
    expect(await store.leads('leader')).toBe(true)
    await store.remove('g')
    expect(await store.all()).toEqual([])
    expect(await store.requests()).toEqual([])
    expect(await store.leads('leader')).toBe(false)
  })
})
