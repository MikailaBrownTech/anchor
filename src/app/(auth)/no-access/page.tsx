import { signOut } from '../actions';

export default function NoAccessPage() {
  return (
    <>
      <h1>No access</h1>
      <p>This account is signed in but is not set up as staff. Ask your program manager to add you.</p>
      <form action={signOut}><button className="wide">Sign out</button></form>
    </>
  );
}
