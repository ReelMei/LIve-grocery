import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { isAdminEmail } from "../config/adminEmails.js";


const admin = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const userId = req.user?.id;

        if (!userId){
            return res.status(401).json({message: "Unauthorized"})
        }
        const user = await prisma.user.findUnique({where: {id: userId}})

        if(!user){
             return res.status(404).json({message: "User not Found"})
        }

        if(isAdminEmail(user.email)){
            if(req.user) req.user.isAdmin = true;
            next()
        } else {
            res.status(403).json({message: "Admin Access is needed"})
        }
       
    } catch (error: any) {
        console.log(error)
        res.status(500).json({message: "Unverified Admin", error: error.message})
    }
};

export default admin;
