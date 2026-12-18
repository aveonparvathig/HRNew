import { describe, it, expect } from 'vitest';
import {
  cleanName, commandReply, deleteLine, parseResults, parseUsers, pinFitsReader, QUERY_USERS, sameName, traceLines, userLine,
} from '../attendance/userFormat';
import { handshakeReply } from '../attendance/punchFormat';

describe('user records from a reader', () => {
  it('reads a user line', () => {
    const { users } = parseUsers('USER PIN=7\tName=Asha R\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0001000100000000\n');
    expect(users).toEqual([{ pin: '7', name: 'Asha R', privilege: 0, card: '', hasPassword: false }]);
  });

  it('notes an administrator, a card and a password, but never keeps the password', () => {
    const { users } = parseUsers('USER PIN=1\tName=Admin\tPri=14\tPasswd=4321\tCard=13375590\tGrp=1');
    expect(users).toEqual([{ pin: '1', name: 'Admin', privilege: 14, card: '13375590', hasPassword: true }]);
    expect(JSON.stringify(users)).not.toContain('4321');
  });

  it('treats a card number of zeros as no card', () => {
    expect(parseUsers('USER PIN=2\tName=B\tCard=0').users[0].card).toBe('');
    expect(parseUsers('USER PIN=2\tName=B\tCard=[0000000000]').users[0].card).toBe('');
  });

  it('passes over fingerprints, faces, log lines and rubbish', () => {
    const body = 'USER PIN=7\tName=Asha\nFP PIN=7\tFID=1\tSize=1200\tValid=1\tTMP=AAAABBBB\nFACE PIN=7\tFID=0\tTMP=CCCC\nOPLOG 4\t0\t2026-12-18 10:00:00\t0\t0\t0\t0\n\nnonsense';
    expect(parseUsers(body)).toEqual({ users: [{ pin: '7', name: 'Asha', privilege: 0, card: '', hasPassword: false }], otherLines: 4 });
  });

  it('takes the later of two lines for one user', () => {
    expect(parseUsers('USER PIN=7\tName=Old\nUSER PIN=7\tName=New').users.map(u => u.name)).toEqual(['New']);
  });

  it('leaves out a user with no usable ID, and the door itself (ID 0)', () => {
    expect(parseUsers('USER Name=Nobody\nUSER PIN=0\tName=Door\nUSER PIN=a b\tName=X').users).toEqual([]);
  });

  it('treats a level it cannot read as an administrator', () => {
    expect(parseUsers('USER PIN=3\tName=C\tPri=super').users[0].privilege).toBe(14);
  });

  it('reads lower-case field names and other names for the same things', () => {
    expect(parseUsers('user pin=9\tname=Dev\tprivilege=0\tcardno=55\tpassword=1').users)
      .toEqual([{ pin: '9', name: 'Dev', privilege: 0, card: '55', hasPassword: true }]);
  });

  it('reads fields separated by spaces, keeping a name with a space whole', () => {
    expect(parseUsers('USER PIN=4 Name=Mary Ann Pri=0 Card=').users[0]).toMatchObject({ pin: '4', name: 'Mary Ann' });
  });
});

describe('commands to a reader', () => {
  it('adds or renames with only the fields named', () => {
    expect(userLine({ pin: '7', name: 'Asha R' })).toBe('DATA UPDATE USERINFO PIN=7\tName=Asha R\tPri=0');
    expect(userLine({ pin: '7', name: 'Asha R', card: '55' })).toBe('DATA UPDATE USERINFO PIN=7\tName=Asha R\tPri=0\tCard=55');
    expect(userLine({ pin: '7', name: 'x' })).not.toMatch(/Passwd/i);
  });

  it('keeps a name from breaking the line', () => {
    expect(cleanName('  Asha\tR\r\nK  ')).toBe('Asha R K');
    expect(userLine({ pin: '7', name: 'A\tPri=14\nC:9:DATA DELETE USERINFO PIN=1' }).split(/[\r\n]/)).toHaveLength(1);
    expect(userLine({ pin: '7', name: 'A\tPri=14' }).split('\t')).toHaveLength(3);
  });

  it('cuts a name to what a reader shows', () => {
    expect(cleanName('Venkata Subramanian Ramachandran Iyer')).toHaveLength(24);
    expect(sameName('Venkata Subramanian Ramachandran', 'venkata subramanian ramachandran iyer')).toBe(true);
    expect(sameName('Asha', 'Asha R')).toBe(false);
  });

  it('says which IDs a reader can take', () => {
    expect(['7', '007', '123456789'].map(pinFitsReader)).toEqual([true, true, true]);
    expect(['EMP001', '', '0', '1234567890', '1 2'].map(pinFitsReader)).toEqual([false, false, false, false, false]);
  });

  it('numbers each command on its own line', () => {
    expect(commandReply([{ seq: 4, line: deleteLine('7') }, { seq: 5, line: QUERY_USERS }]))
      .toBe('C:4:DATA DELETE USERINFO PIN=7\nC:5:DATA QUERY USERINFO\n');
  });

  it('reads what became of them', () => {
    expect(parseResults('ID=4&Return=0&CMD=DATA\nID=5&Return=-1002&CMD=DATA\r\n')).toEqual([{ seq: 4, code: 0 }, { seq: 5, code: -1002 }]);
    expect(parseResults('ID=x&Return=0\nReturn=0\nrubbish\n')).toEqual([]);
  });
});

describe('first contact', () => {
  const d = { serialNumber: 'A1', attlogStamp: '5', utcOffsetMinutes: 330, setClock: true };
  it('asks for punches only unless users are managed here', () => {
    expect(handshakeReply(d)).toContain('TransFlag=1000000000\n');
    expect(handshakeReply(d)).toContain('OPERLOGStamp=9999\n');
  });
  it('asks for user records too when they are', () => {
    const reply = handshakeReply({ ...d, syncUsers: true, userStamp: '12' });
    expect(reply).toContain('TransFlag=1101100000\n');
    expect(reply).toContain('OPERLOGStamp=12\n');
    expect(reply).toContain('ATTLOGStamp=5\n');
  });
});

describe('recording what a reader says', () => {
  it('stars passwords and cuts out anything long enough to be a fingerprint', () => {
    const template = 'Tk9UQVJFQUxURU1QTEFURQ'.repeat(40);
    const [user, finger] = traceLines(`USER PIN=7\tName=Asha\tPasswd=4321\tCard=\nFP PIN=7\tFID=1\tTMP=${template}`);
    expect(user).toBe('USER PIN=7\tName=Asha\tPasswd=***\tCard=');
    expect(finger).toBe(`FP PIN=7\tFID=1\tTMP=${template.slice(0, 12)}...(${template.length} characters)`);
  });
  it('keeps the first lines and counts the rest', () => {
    const lines = traceLines(Array.from({ length: 55 }, (_, i) => `USER PIN=${i + 1}`).join('\n'));
    expect(lines).toHaveLength(41);
    expect(lines[40]).toBe('(15 more lines)');
  });
});
