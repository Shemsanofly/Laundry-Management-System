import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, PORTAL_PERMISSIONS, isPermissionKey } from './permissions.js';
import { DEFAULT_ROLES } from './roles.js';
import { normalizeTanzanianPhone } from './validation.js';

describe('permission catalog', () => {
  it('has unique keys', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('every default role only references catalog permissions', () => {
    for (const role of DEFAULT_ROLES) {
      for (const p of role.permissions) expect(isPermissionKey(p)).toBe(true);
      expect(new Set(role.permissions).size).toBe(role.permissions.length);
    }
  });

  it('keeps staff and customer permissions apart', () => {
    for (const role of DEFAULT_ROLES) {
      const hasPortal = role.permissions.some((p) => PORTAL_PERMISSIONS.includes(p));
      const hasStaff = role.permissions.some((p) => !PORTAL_PERMISSIONS.includes(p));
      if (role.audience === 'CUSTOMER') expect(hasStaff).toBe(false);
      else expect(hasPortal).toBe(false);
    }
  });

  it('drivers only see assigned logistics', () => {
    const driver = DEFAULT_ROLES.find((r) => r.key === 'driver');
    expect(driver?.permissions).toContain('logistics.view_assigned');
    expect(driver?.permissions).not.toContain('logistics.view');
  });
});

describe('normalizeTanzanianPhone', () => {
  it.each([
    ['0712 345 678', '+255712345678'],
    ['+255 712 345 678', '+255712345678'],
    ['255-777-123-456', '+255777123456'],
    ['024 223 1234', '+255242231234'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeTanzanianPhone(input)).toBe(expected);
  });

  it.each(['12345', '+254712345678', '0812345678', '07123456789'])('rejects %s', (input) => {
    expect(normalizeTanzanianPhone(input)).toBeNull();
  });
});
