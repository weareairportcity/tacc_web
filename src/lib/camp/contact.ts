/**
 * Children in Children's Church register through a parent or guardian and
 * have no phone or email of their own. Their phone slot (one registration per
 * phone in a camp) holds an internal marker, so a guardian can register as many
 * children as they like; every text and code for them goes to the guardian's
 * number. Use CONTACT_PHONE_SQL wherever a registration's phone is used to reach
 * someone, never r.phone.
 */
export const CHILD_PHONE_PREFIX = "child:";
export const CHILDREN_FELLOWSHIP = "Children's Church";

export const isChildPhone = (phone: string) => String(phone ?? "").startsWith(CHILD_PHONE_PREFIX);

/** SQL for the number to reach a registration on (alias r). */
export const CONTACT_PHONE_SQL = "(CASE WHEN r.phone LIKE 'child:%' THEN r.guardian_phone ELSE r.phone END)";
