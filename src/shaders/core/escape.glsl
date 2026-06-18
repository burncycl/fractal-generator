// Escape-loop result. smoothIter and de are only valid when escaped == true (G1).
struct EscapeResult {
    float smoothIter;   // valid only when escaped
    float r2;           // |z|^2 at termination
    float de;           // distance estimate, valid only when escaped
    bool  escaped;      // true = bailout hit; false = hit maxIter (interior)
};
