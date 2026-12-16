const capabilities = [
  {
    title: "Requests, from intake to done",
    description:
      "Teams send a request once, and WorkBot tracks it from the moment it arrives until it is resolved.",
  },
  {
    title: "Policies in one place",
    description:
      "Every company policy lives in one readable library, so anyone can find the rule that applies.",
  },
  {
    title: "One console for the teams",
    description:
      "Each team works from the same console instead of a scatter of inboxes and spreadsheets.",
  },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-6 py-20 font-sans sm:px-10 sm:py-28">
      <section className="flex flex-col gap-6">
        <p className="text-sm font-semibold uppercase tracking-widest text-foreground/60">
          WorkBot
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          The assistant for the teams that keep a company running.
        </h1>
        <p className="max-w-2xl text-lg leading-8 text-foreground/70">
          WorkBot takes in requests for operations, finance, support, people and
          IT, keeps the company&apos;s policies readable, and gives each team
          one place to work from.
        </p>
      </section>
      <section aria-labelledby="capabilities">
        <h2 id="capabilities" className="sr-only">
          What WorkBot does
        </h2>
        <ul className="grid gap-6 md:grid-cols-3">
          {capabilities.map((capability) => (
            <li
              key={capability.title}
              className="flex flex-col gap-2 rounded-2xl border border-foreground/10 p-6"
            >
              <h3 className="text-lg font-semibold">{capability.title}</h3>
              <p className="leading-7 text-foreground/70">
                {capability.description}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
