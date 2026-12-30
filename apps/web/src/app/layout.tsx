import Link from "next/link";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteFooter } from "@/components/organisms/site-footer";
import { SiteHeader } from "@/components/organisms/site-header";
import { Suspense } from "react";
import { currentUser } from "@/lib/auth";
import { customer } from "@/lib/customer";
import { config } from "@/lib/config";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    template: `%s | ${customer.assistant}`,
    default: customer.assistant,
  },
  description:
    "WorkBot is an enterprise workflow platform, built one feature at a time during Plank's AI FDE course.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SiteHeader
          name={customer.assistant}
          account={
            <Suspense fallback={null}>
              <Account />
            </Suspense>
          }
        />
        {children}
        <SiteFooter commit={config.commit} />
      </body>
    </html>
  );
}

// The signed-in user's name, or a link to sign in.
async function Account() {
  const user = await currentUser();
  return user ? (
    <span className="shrink-0 text-xs text-muted-foreground">
      {user.name} · {user.role}
    </span>
  ) : (
    <Link href="/sign-in" className="shrink-0 text-xs text-muted-foreground">
      Sign in
    </Link>
  );
}
