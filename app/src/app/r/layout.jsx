import LocalBackendGate from "../../components/LocalBackendGate.jsx";

// A public share link (#838) reads the API for the copy it shows. In the
// desktop shell that base is not known until boot (`lib/localBackend.js`),
// and a link opened there has to ask the same backend the rest of the app
// does, which then says it has no links.
export default function SharedLayout({ children }) {
  return <LocalBackendGate>{children}</LocalBackendGate>;
}
