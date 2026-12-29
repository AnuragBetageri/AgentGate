import { FilterListPipe } from './filter-list.pipe';

describe('FilterListPipe', () => {
  const pipe = new FilterListPipe();
  const users = [
    { email: 'ada@agentgate.test', role: 'admin' },
    { email: 'linus@agentgate.test', role: 'member' },
  ];
  const text = (user: (typeof users)[number]) => `${user.email} ${user.role}`;

  it('returns the same list when the query is blank', () => {
    expect(pipe.transform(users, '  ', text)).toBe(users);
  });

  it('keeps items whose text contains every word of the query, ignoring case', () => {
    expect(pipe.transform(users, 'ADA', text)).toEqual([users[0]]);
    expect(pipe.transform(users, 'member linus', text)).toEqual([users[1]]);
    expect(pipe.transform(users, 'admin linus', text)).toEqual([]);
  });
});
