import { MessageCircle, Phone } from "lucide-react";
import { titleClass } from "@/components/camp/ui";

const button = "cm-press inline-flex h-11 w-11 flex-none items-center justify-center rounded-full border border-stone-border bg-white";

/** The people in their room, with Call and WhatsApp. Under-18s show no number. */
export function Roommates({ people }: { people: { name: string; phone: string | null }[] }) {
  if (!people.length) return null;
  return (
    <section className="flex flex-col">
      <h2 className={`${titleClass} mb-3`}>Your roommates</h2>
      <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
        {people.map((p, i) => (
          <li key={i} className="flex min-h-16 items-center gap-2.5 border-t border-stone-border px-4 py-2.5 first:border-t-0">
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{p.name}</span>
            {p.phone && (
              <>
                <a href={`tel:+${p.phone}`} aria-label={`Call ${p.name}`} className={button}>
                  <Phone className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
                </a>
                <a href={`https://wa.me/${p.phone}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${p.name}`} className={button}>
                  <MessageCircle className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] text-warm-gray">People in your room can see your number too.</p>
    </section>
  );
}
