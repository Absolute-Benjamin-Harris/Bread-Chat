import { formatClock, formatDate, formatListTime, formatMessageTime, isSameDay } from './messageTime';

describe('formatClock', () => {
  it('formats morning times with AM', () => {
    expect(formatClock(9, 5)).toBe('9:05 AM');
  });

  it('formats afternoon times with PM', () => {
    expect(formatClock(15, 45)).toBe('3:45 PM');
  });

  it('renders midnight as 12 AM', () => {
    expect(formatClock(0, 0)).toBe('12:00 AM');
  });

  it('renders noon as 12 PM', () => {
    expect(formatClock(12, 30)).toBe('12:30 PM');
  });

  it('zero-pads the minutes', () => {
    expect(formatClock(8, 9)).toBe('8:09 AM');
  });
});

describe('isSameDay', () => {
  it('is true for two times on the same calendar day', () => {
    expect(isSameDay(new Date(2024, 5, 3, 1, 0), new Date(2024, 5, 3, 23, 59))).toBe(true);
  });

  it('is false across a day boundary', () => {
    expect(isSameDay(new Date(2024, 5, 3, 23, 59), new Date(2024, 5, 4, 0, 1))).toBe(false);
  });
});

describe('formatDate', () => {
  it('omits the year within the current year', () => {
    expect(formatDate(new Date(2024, 0, 1), new Date(2024, 6, 4))).toBe('Jan 1');
  });

  it('includes the year for a prior year', () => {
    expect(formatDate(new Date(2023, 11, 25), new Date(2024, 6, 4))).toBe('Dec 25 2023');
  });
});

describe('formatMessageTime', () => {
  it('shows only the time for a message sent today', () => {
    const now = new Date(2024, 0, 1, 18, 0);
    const sent = new Date(2024, 0, 1, 14, 7);
    expect(formatMessageTime(sent.getTime(), now.getTime())).toBe('2:07 PM');
  });

  it('prefixes the date for an earlier day this year', () => {
    const now = new Date(2024, 6, 4, 12, 0);
    const sent = new Date(2024, 0, 1, 14, 7);
    expect(formatMessageTime(sent.getTime(), now.getTime())).toBe('Jan 1, 2:07 PM');
  });

  it('includes the year for a message from a prior year', () => {
    const now = new Date(2024, 0, 2, 9, 0);
    const sent = new Date(2023, 11, 31, 23, 30);
    expect(formatMessageTime(sent.getTime(), now.getTime())).toBe('Dec 31 2023, 11:30 PM');
  });
});

describe('formatListTime', () => {
  it('shows only the clock for a message sent today', () => {
    const now = new Date(2024, 0, 1, 18, 0);
    const sent = new Date(2024, 0, 1, 14, 7);
    expect(formatListTime(sent.getTime(), now.getTime())).toBe('2:07 PM');
  });

  it('shows the short date (no time) for an earlier day', () => {
    const now = new Date(2024, 6, 4, 12, 0);
    const sent = new Date(2024, 6, 1, 14, 7);
    expect(formatListTime(sent.getTime(), now.getTime())).toBe('Jul 1');
  });
});
