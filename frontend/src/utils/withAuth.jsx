import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { clearToken, isLoggedIn } from "./auth";

// Wraps a page so only logged-in users see it.
// Checks that the token exists AND has not expired; the backend still verifies the signature,
// and a 401 from it logs the user out (see AuthContext).
const withAuth = (WrappedComponent) => {
    const AuthComponent = (props) => {
        const navigate = useNavigate();
        const location = useLocation();
        const loggedIn = isLoggedIn();

        useEffect(() => {
            if (!loggedIn) {
                clearToken();
                // remember the page, so after logging in the user comes back here (e.g. a meeting link)
                navigate("/auth", { replace: true, state: { from: location.pathname } });
            }
        }, [loggedIn, navigate, location.pathname]);

        // render nothing while redirecting: no protected page, no API calls, no camera prompt
        return loggedIn ? <WrappedComponent {...props} /> : null;
    };
    return AuthComponent;
};

export default withAuth;
