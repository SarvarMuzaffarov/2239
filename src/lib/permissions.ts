import type { UserAccount, PermissionResource, PermissionAction, AdminPermissions } from '../types';

export interface ResourceDefinition {
  id: PermissionResource;
  nameUz: string;
  descriptionUz: string;
  availableActions: PermissionAction[];
}

export const PERMISSION_RESOURCES: ResourceDefinition[] = [
  {
    id: 'dashboard',
    nameUz: 'Dashboard / Bosh sahifa',
    descriptionUz: 'Umumiy hisobot va tezkor boshqaruv paneli',
    availableActions: ['view'],
  },
  {
    id: 'students',
    nameUz: 'Talabalar',
    descriptionUz: 'Talabalar profili, paroli, ma’lumotlarini boshqarish',
    availableActions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    id: 'supervisors',
    nameUz: 'Ilmiy rahbarlar',
    descriptionUz: 'Ilmiy rahbarlar profili va biriktirilgan talabalar',
    availableActions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    id: 'projects',
    nameUz: 'Ilmiy loyihalar',
    descriptionUz: 'Talabalar ilmiy-tadqiqot loyihalari',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'startups',
    nameUz: 'Startap tashabbuslari',
    descriptionUz: 'Startap va innovatsion ishlanmalar',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'achievements',
    nameUz: 'Talabalar yutuqlari',
    descriptionUz: 'Olimpiada, tanlov va stipendiyalar',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'certificates',
    nameUz: 'Diplom va Sertifikatlar',
    descriptionUz: 'Sertifikat berish, tahrirlash, bekor qilish va QR verifikatsiya',
    availableActions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    id: 'language_certificates',
    nameUz: 'Til sertifikatlari',
    descriptionUz: 'IELTS, CEFR va boshqa til sertifikatlarini tekshirish hamda tasdiqlash',
    availableActions: ['view', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'events',
    nameUz: 'Tadbirlar va anjumanlar',
    descriptionUz: 'Universitet tadbirlari va ishtirokchilar ro‘yxati',
    availableActions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    id: 'competitions',
    nameUz: 'Tanlovlar va musobaqalar',
    descriptionUz: 'Grant va tanlov arizalarini ko‘rish hamda eksport qilish',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'olympiads',
    nameUz: 'Online Olimpiadalar va Testlar',
    descriptionUz: 'Online test tuzish, olimpiadalarni boshqarish, natija va diplomlar berish',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'scholarships',
    nameUz: 'Stipendiyalar va Grantlar',
    descriptionUz: 'Nomdor stipendiyalar, grant dasturlari va talaba arizalarini baholash',
    availableActions: ['view', 'create', 'edit', 'delete', 'approve', 'export'],
  },
  {
    id: 'polls',
    nameUz: 'So‘rovnomalar va Ovoz berish',
    descriptionUz: 'Universitet miqyosida tezkor so‘rovnoma va ovoz berish yaratish',
    availableActions: ['view', 'create', 'edit', 'delete'],
  },
  {
    id: 'announcements',
    nameUz: 'E’lonlar va xabarnomalar',
    descriptionUz: 'Talabalar va rahbarlar uchun e’lonlar chiqarish',
    availableActions: ['view', 'create', 'edit', 'delete'],
  },
  {
    id: 'clubs',
    nameUz: 'To‘garaklar va jadval',
    descriptionUz: 'Ilmiy-ijodiy to‘garaklar va dars jadvalini boshqarish',
    availableActions: ['view', 'create', 'edit', 'delete'],
  },
  {
    id: 'statistics',
    nameUz: 'Statistika va tahlil',
    descriptionUz: '18 ta ta’lim yo‘nalishi bo‘yicha chuqur ko‘rsatkichlar',
    availableActions: ['view', 'export'],
  },
  {
    id: 'excel',
    nameUz: 'Excel ma’lumotlarni yuklab olish',
    descriptionUz: 'Barcha reestr va ro‘yxatlarni Excel fayl shaklida yuklash',
    availableActions: ['view', 'export'],
  },
  {
    id: 'portfolio',
    nameUz: 'Iqtidorli talaba portfoliosi',
    descriptionUz: 'Talabaning jamlangan elektron portfoliosini ko‘rish va yuklab olish',
    availableActions: ['view', 'export'],
  },
  {
    id: 'admins',
    nameUz: 'Adminlar ro‘yxati (Faqat ko‘rish)',
    descriptionUz: 'Adminlar ro‘yxatini ko‘rish (yaratish/tahrirlash/o‘chirish faqat Super Admin huquqida)',
    availableActions: ['view'],
  },
  {
    id: 'audit_logs',
    nameUz: 'Audit jurnali (Xavfsizlik)',
    descriptionUz: 'Tizimda bajarilgan harakatlar tarixi va xavfsizlik loglari',
    availableActions: ['view', 'export'],
  },
  {
    id: 'trash',
    nameUz: 'Chiqindilar qutisi (Trash)',
    descriptionUz: 'O‘chirilgan yozuvlarni ko‘rish va tiklash (butunlay o‘chirish faqat Super Adminda)',
    availableActions: ['view', 'edit'],
  },
];

export const ACTION_NAMES_UZ: Record<PermissionAction, string> = {
  view: 'Ko‘rish',
  create: 'Qo‘shish',
  edit: 'Tahrirlash',
  delete: 'O‘chirish',
  approve: 'Tasdiqlash/Rad etish',
  export: 'Excel eksport',
};

/**
 * Normalizes an AdminPermissions map so every defined resource and action
 * holds an explicit boolean (prevents stale keys or Firestore merge ambiguities).
 */
export function normalizeAdminPermissions(input?: AdminPermissions | null): AdminPermissions {
  const source = input || {};
  const normalized: AdminPermissions = {};
  for (const res of PERMISSION_RESOURCES) {
    const srcRes = source[res.id] || {};
    const targetRes: { [action in PermissionAction]?: boolean } = {};
    for (const act of res.availableActions) {
      targetRes[act] = Boolean(srcRes[act]);
    }
    // If any modification/export action is true, ensure view is true
    if (res.availableActions.includes('view') && Object.values(targetRes).some(Boolean)) {
      targetRes.view = true;
    }
    normalized[res.id] = targetRes;
  }
  return normalized;
}

/**
 * Checks whether user has permission to perform action on resource.
 * Super Admin has unconditional full access to everything.
 */
export function hasPermission(
  user: UserAccount | null | undefined,
  resource: PermissionResource,
  action: PermissionAction = 'view'
): boolean {
  if (!user || user.isActive === false || user.isDeleted) return false;

  // Super Admin has ALL permissions always
  if (user.role === 'superAdmin') return true;

  // Normal admin permissions check
  if (user.role === 'admin') {
    // Admins management mutations, Audit logs mutations, and Trash permanent delete are strictly Super Admin only
    if (resource === 'admins' && (action === 'create' || action === 'delete' || action === 'edit')) {
      return false;
    }
    if (resource === 'trash' && action === 'delete') {
      return false; // Only Super Admin can permanent delete
    }

    // Check custom permissions if configured on the user
    if (user.permissions !== undefined && user.permissions !== null) {
      const resPerms = user.permissions[resource];

      // Backward compatibility for legacy admin accounts created before language_certificates was added to matrix
      if (resource === 'language_certificates' && resPerms === undefined) {
        const certPerms = user.permissions['certificates'];
        if (certPerms) {
          if (action === 'approve') return Boolean(certPerms.edit || certPerms.create || certPerms.approve);
          if (Boolean(certPerms[action])) return true;
        }
      }

      const hasDirect = !!resPerms?.[action];
      if (hasDirect) return true;

      // If checking export action, also allow if global 'excel' export is granted
      if (action === 'export' && !!user.permissions['excel']?.export) {
        return true;
      }

      // If checking view action, grant access if user has any action permitted on this resource
      if (action === 'view') {
        if (resPerms && Object.values(resPerms).some(Boolean)) return true;
        if (resource === 'statistics' && !!user.permissions['dashboard']?.view) return true;
        if (resource === 'dashboard' && !!user.permissions['statistics']?.view) return true;
      }

      return false;
    }

    // Default fallback permissions for legacy admin accounts where permissions object was never configured:
    if (resource === 'admins' || resource === 'trash' || resource === 'audit_logs') {
      return action === 'view';
    }
    if (action === 'view') return true;
    if (['events', 'announcements', 'olympiads', 'scholarships', 'polls', 'clubs'].includes(resource)) {
      if (['view', 'create', 'edit', 'delete', 'approve', 'export'].includes(action)) return true;
    }
    if (['projects', 'startups', 'achievements', 'certificates', 'language_certificates'].includes(resource)) {
      if (['create', 'edit', 'delete', 'approve', 'export'].includes(action)) return true;
    }
    if (['students', 'supervisors'].includes(resource)) {
      if (['create', 'edit', 'delete', 'export'].includes(action)) return true;
    }
    if (['excel', 'statistics', 'portfolio'].includes(resource)) {
      return action === 'export';
    }
    return false;
  }

  return false;
}

/**
 * Standard complete permission preset for full Admin
 */
export function getFullAdminPermissions(): AdminPermissions {
  const perms: AdminPermissions = {};
  PERMISSION_RESOURCES.forEach(res => {
    perms[res.id] = {};
    res.availableActions.forEach(act => {
      if (res.id === 'admins' && (act === 'create' || act === 'delete' || act === 'edit')) {
        perms[res.id]![act] = false;
      } else if (res.id === 'trash' && act === 'delete') {
        perms[res.id]![act] = false;
      } else {
        perms[res.id]![act] = true;
      }
    });
  });
  return perms;
}

/**
 * Standard read-only permission preset
 */
export function getReadOnlyPermissions(): AdminPermissions {
  const perms: AdminPermissions = {};
  PERMISSION_RESOURCES.forEach(res => {
    const entry: { [action in PermissionAction]?: boolean } = {};
    res.availableActions.forEach(act => {
      entry[act] = act === 'view';
    });
    perms[res.id] = entry;
  });
  return perms;
}

/**
 * Empty (no access) permission preset with explicit false booleans
 */
export function getEmptyPermissions(): AdminPermissions {
  return normalizeAdminPermissions({});
}
