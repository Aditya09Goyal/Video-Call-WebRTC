import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import LandingPage from './pages/landing.jsx';
import AuthenticationPage from './pages/authentication.jsx';
import AuthProvider from './contexts/AuthContext.jsx';
import ThemeProvider from './theme/ThemeContext.jsx';
import VideoMeetComponent from './pages/VideoMeet.jsx';
import HomeComponent from './pages/home.jsx';
import History from './pages/history.jsx';
import { SpeedInsights } from "@vercel/speed-insights/react"
import withAuth from './utils/withAuth.jsx';

// pages that need a valid login (an expired or missing token goes to /auth, then back here)
const ProtectedHome = withAuth(HomeComponent);
const ProtectedHistory = withAuth(History);
const ProtectedMeeting = withAuth(VideoMeetComponent);


function App() {

  return (
   <>
   <SpeedInsights />
   <ThemeProvider>
   <Router>
    <AuthProvider>
    <Routes>
      <Route path="/" element={<LandingPage/>}/>
      <Route path="/auth" element={<AuthenticationPage/>}/>
      <Route path="/home" element={<ProtectedHome/>}/>
      <Route path="/history" element={<ProtectedHistory/>}/>
      <Route path="/:url" element={<ProtectedMeeting/>}/>

      <Route path="*" element={<Navigate to="/" />} />

    </Routes>
    </AuthProvider>
   </Router>
   </ThemeProvider>
   </> 
  )
}

export default App;
