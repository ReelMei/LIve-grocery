declare global {
    namespace Express {
        interface Request {
            user? : {
                id: string,
                isAdmin?: boolean;
            }
            courierSession?: { id: string; version: number }
            courier?: { id: string; name: string; email: string }
        }
    }
}


export {};
