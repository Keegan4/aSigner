import {
  IconBook,
  IconCamera,
  IconChart,
  IconChat,
  IconClock,
  IconFilm,
  IconRecord,
  IconUsers,
} from "@/components/ui/Icons";

export type NavItem = {
  href: string;
  label: string;
  /** One line for its card on the home page, which the `primary` ones have. */
  description?: string;
  icon: typeof IconBook;
  /** Shown only when signed in (these pages need an account). */
  signedIn?: boolean;
  /** Kept in the header bar on large screens; the rest go under "More". */
  primary?: boolean;
};

/** Every page in the header, in order. Visibility rules match the home page links before the redesign. */
export const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Lessons",
    icon: IconBook,
    primary: true,
  },
  {
    href: "/progress",
    label: "Progress",
    description: "See which signs are due for review and how far you have got.",
    icon: IconChart,
    signedIn: true,
    primary: true,
  },
  {
    href: "/translate",
    label: "Translate",
    description: "Sign to the camera and see what the sign model reads, sign by sign and as sentences.",
    icon: IconChat,
    signedIn: true,
    primary: true,
  },
  {
    href: "/check",
    label: "Camera check",
    description: "Check that your camera works and that your hands, body and face are tracked.",
    icon: IconCamera,
    primary: true,
  },
  {
    href: "/translations",
    label: "Past translations",
    icon: IconClock,
    signedIn: true,
  },
  {
    href: "/translate/video",
    label: "Translate a video",
    icon: IconFilm,
    signedIn: true,
  },
  {
    href: "/record",
    label: "Record training clips",
    icon: IconRecord,
    signedIn: true,
  },
  {
    href: "/train",
    label: "Help train the sign model",
    icon: IconUsers,
  },
];
